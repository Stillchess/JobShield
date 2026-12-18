import {failed,record,watchErrors} from '../core/diagnostics';
import type { JobDiscoveryAssessment } from '../types/discovery';
import { scanBossDomTargets } from '../core/dom/boss-adapter';
import { waitForRecruitmentDomReady } from '../core/dom/spa-observer';
import { LocalStore } from '../core/storage/local-store';
import { scanLoadedJobCandidates } from '../features/discovery/job-candidate';
import { JobMatcher } from '../features/discovery/job-matcher';
import {
  JobRankingController,
  type RankableDomJob
} from '../features/discovery/job-ranking';
import { FilterEngine } from '../features/filtering/filter-engine';
import { HideController } from '../features/filtering/hide-controller';
import { RestoreController } from '../features/filtering/restore-controller';
import { WhitelistManager } from '../features/filtering/whitelist';
import { PageToolbar } from '../ui/content/page-toolbar';

export interface JobShieldRuntimeOptions {
  doc?: Document;
  store?: LocalStore;
  mountToolbar?: boolean;
  observeMutations?: boolean;
}

type RuntimeMessageHandler = (
  msg: { type?: string },
  sender: chrome.runtime.MessageSender,
  sendResponse: (response: unknown) => void
) => boolean;

/**
 * JobShield Content Script 核心运行时协调器（JobShield 2.0）：
 * - 用户只需配置一次求职偏好，正常浏览 BOSS 页面时后台自动增量分析风险与匹配度
 * - 完整管理 store.subscribe、MutationObserver、SPA 路由监听与消息通道的生命周期清理
 */
export class JobShieldRuntime {
  public readonly doc: Document;
  public readonly store: LocalStore;
  public readonly filterEngine: FilterEngine;
  public readonly whitelistManager: WhitelistManager;
  public readonly hideController: HideController;
  public readonly restoreController: RestoreController;
  public readonly jobMatcher: JobMatcher;
  public readonly rankingController: JobRankingController;

  private readonly ownsStore: boolean;
  private toolbar: PageToolbar | null = null;
  private observer: MutationObserver | null = null;
  private unsubscribeStore: (() => void) | null = null;
  private runtimeMessageListener: RuntimeMessageHandler | null = null;
  private popstateListener: (() => void) | null = null;
  private hashchangeListener: (() => void) | null = null;
  private lastObservedHref = '';
  private debounceTimer: ReturnType<typeof setTimeout> | null = null;
  private isScanning = false;
  private pendingRescan = false;
  private started = false;
  private readonly lifetime = new AbortController();
  private detachErrors?: () => void;
  private channel?: typeof chrome.runtime.onMessage;
  private hasIdentity = false;
  private readonly onHide = (event: PageTransitionEvent) => {
    if (!event.persisted) this.stop();
  };
  private live(): boolean {
    if (this.lifetime.signal.aborted) return false;
    try {
      if (this.hasIdentity && !chrome.runtime.id) throw new Error('Extension context invalidated');
      return true;
    } catch (err) {
      failed('runtime','identity',err);
      this.stop();
      return false;
    }
  }
  private lastHydrateError: Error | null = null;
  private latestAssessments: JobDiscoveryAssessment[] = [];
  private trackedCandidateElements: HTMLElement[] = [];
  private readonly mountToolbarFlag: boolean;
  private readonly observeMutationsFlag: boolean;

  constructor(options?: JobShieldRuntimeOptions) {
    this.doc = options?.doc ?? document;
    this.ownsStore = !options?.store;
    this.store = options?.store ?? new LocalStore();
    this.filterEngine = new FilterEngine();
    this.whitelistManager = new WhitelistManager(this.store);
    this.hideController = new HideController();
    this.restoreController = new RestoreController(
      this.store,
      this.hideController,
      this.whitelistManager
    );
    this.jobMatcher = new JobMatcher(this.filterEngine);
    this.rankingController = new JobRankingController();
    this.mountToolbarFlag = options?.mountToolbar ?? true;
    this.observeMutationsFlag = options?.observeMutations ?? true;

    this.bindControllerHooks();
  }

  public getLastHydrateError(): Error | null {
    return this.lastHydrateError;
  }

  public async start(): Promise<void> {
    if (this.started || this.lifetime.signal.aborted) {
      record('content','duplicate','init');
      return;
    }
    this.started = true;
    this.detachErrors = watchErrors(this.doc.defaultView ?? this.doc, 'content', () => this.stop());
    this.doc.defaultView?.addEventListener('pagehide', this.onHide);
    record('content','start','init');
    try {
      this.hasIdentity = typeof chrome !== 'undefined' && !!chrome.runtime?.id;
      await this.initialize();
    } catch (err) {
      failed('content','init',err);
      this.stop();
    }
  }

  private async initialize() {

    try {
      await this.store.hydrate();
      this.lastHydrateError = null;
    } catch (err) {
      this.lastHydrateError = err instanceof Error ? err : new Error(String(err));
      failed('storage','hydrate',err);
    }
    if (!this.live()) return;

    if (this.mountToolbarFlag) {
      this.toolbar = new PageToolbar({
        store: this.store,
        restoreController: this.restoreController,
        whitelistManager: this.whitelistManager,
        getAssessments: () => this.latestAssessments
      });
      this.toolbar.mount(this.doc);
    }

    this.lastObservedHref = this.doc.defaultView?.location?.href ?? '';

    // 若动态 SPA 首屏尚未渲染完岗位容器，轻量等待首批节点就绪（不阻塞已就绪文档）
    await waitForRecruitmentDomReady(this.doc, {
      signal: this.lifetime.signal,
      timeoutMs: this.observeMutationsFlag ? 600 : 0
    });
    if (!this.live()) return;

    await this.scanAndApply();
    if (!this.live()) return;

    // 监听用户修改设置、求职偏好、白名单或本地排序方式 -> 立即重新评估当前已加载岗位！
    this.unsubscribeStore = this.store.subscribe((changedKeys) => {
      if (this.isScanning && changedKeys.length === 1 && changedKeys[0] === 'hiddenRecords') {
        return;
      }
      void this.scanAndApply().catch(err=>failed('content','scan',err));
    });

    if (this.observeMutationsFlag && this.doc.body) {
      this.observer = new MutationObserver((mutations) => {
        if (!this.live() || this.isScanning) return;
        const hasExternalChange = mutations.some((m) => {
          if (this.isInternalPluginNode(m.target)) return false;
          // 若仅是插件自身挂载/移除子节点（如内联标签），跳过无效重扫
          if (m.type === 'childList') {
            const changedNodes = [...Array.from(m.addedNodes), ...Array.from(m.removedNodes)];
            if (
              changedNodes.length > 0 &&
              changedNodes.every((n) => this.isInternalPluginNode(n))
            ) {
              return false;
            }
          }
          return true;
        });
        if (!hasExternalChange) return;

        // 检测隔离世界下 Vue Router pushState/replaceState 引发的 SPA URL 切换
        const currentHref = this.doc.defaultView?.location?.href ?? '';
        if (currentHref && currentHref !== this.lastObservedHref) {
          this.handleSpaRouteTransition(currentHref);
          return;
        }

        this.scheduleDebouncedScan();
      });

      record('observer','bind','watch');
      this.observer.observe(this.doc.body, {
        childList: true,
        subtree: true
      });
    }

    const win = this.doc.defaultView;
    if (win) {
      this.popstateListener = () => {
        this.handleSpaRouteTransition(win.location?.href ?? '');
      };
      this.hashchangeListener = () => {
        this.handleSpaRouteTransition(win.location?.href ?? '');
      };
      win.addEventListener('popstate', this.popstateListener);
      win.addEventListener('hashchange', this.hashchangeListener);
    }

    this.bindExtensionMessageChannel();
  }

  /**
   * 停止页面运行时：清理所有定时器、MutationObserver、Store 订阅、路由监听与视觉注入状态
   */
  public stop(): void {
    if (this.lifetime.signal.aborted) return;
    this.started = false;
    this.pendingRescan = false;
    this.lifetime.abort();
    this.detachErrors?.();
    this.doc.defaultView?.removeEventListener('pagehide', this.onHide);
    record('content','stop','dispose');
    if (this.observer) record('observer','unbind','watch');
    if (this.debounceTimer) {
      clearTimeout(this.debounceTimer);
      this.debounceTimer = null;
    }

    this.observer?.disconnect();
    this.observer = null;

    this.unsubscribeStore?.();
    this.unsubscribeStore = null;

    const win = this.doc.defaultView;
    if (win && this.popstateListener) {
      win.removeEventListener('popstate', this.popstateListener);
    }
    if (win && this.hashchangeListener) {
      win.removeEventListener('hashchange', this.hashchangeListener);
    }
    this.popstateListener = null;
    this.hashchangeListener = null;

    try {
      if (this.runtimeMessageListener) {
        this.channel?.removeListener(this.runtimeMessageListener);
        record('runtime','unbind','onMessage');
      }
    } catch (err) { failed('runtime','dispose',err); }
    this.runtimeMessageListener = null;
    this.channel = undefined;
    this.latestAssessments = [];

    this.toolbar?.unmount();
    this.toolbar = null;

    this.hideController.clearAll();
    if (this.trackedCandidateElements.length > 0) {
      this.rankingController.restoreOriginalOrder(this.trackedCandidateElements);
      this.rankingController.clearAllBadges(this.trackedCandidateElements);
      this.trackedCandidateElements = [];
    }

    if (this.ownsStore) {
      this.store.dispose();
    }

    this.started = false;
  }

  /**
   * 扫描当前页面已加载的真实可见节点并应用风险过滤、轻量岗位匹配标记与本地排序
   */
  public async scanAndApply(): Promise<{
    scannedCount: number;
    assessments: JobDiscoveryAssessment[];
  }> {
    if (!this.live()) return {scannedCount:0,assessments:[]};
    if (this.isScanning) {
      this.pendingRescan = true;
      return {
        scannedCount: 0,
        assessments: this.latestAssessments
      };
    }

    this.isScanning = true;
    try {
      const settings = this.store.getFilterSettings();
      const preferences = this.store.getUserPreferences();
      const { sortMode } = this.store.getDiscoveryState();

      // 若用户暂停了自动防护，立即恢复原始页面显示（清理拦截、排序与卡片高亮）
      if (!settings.enabled) {
        this.hideController.clearAll();
      }

      const pathname = this.doc.defaultView?.location?.pathname ?? '';
      const domTargets = scanBossDomTargets(this.doc, pathname);

      const loadedCandidates = scanLoadedJobCandidates(this.doc);
      this.trackedCandidateElements = loadedCandidates.map((c) => c.element);
      const candidateByElement = new Map<HTMLElement, RankableDomJob>();
      const rankableJobs: RankableDomJob[] = [];

      for (const { element, candidate } of loadedCandidates) {
        const filterOpts = {
          settings,
          isWhitelisted: this.whitelistManager.isWhitelisted(candidate.identity),
          isManuallyRestored: this.restoreController.isManuallyRestored(candidate.identity),
          recordMessageHistory: false
        };
        const assessment = this.jobMatcher.assessCandidate(candidate, preferences, filterOpts);
        const rankEntry: RankableDomJob = { element, assessment };
        candidateByElement.set(element, rankEntry);
        rankableJobs.push(rankEntry);
      }

      for (const target of domTargets) {
        const matchedCandidate = candidateByElement.get(target.element);
        const isHighValue =
          matchedCandidate !== undefined &&
          ((matchedCandidate.assessment.jobMatchScore !== null &&
            matchedCandidate.assessment.jobMatchScore >= 75) ||
            matchedCandidate.assessment.jobQualityScore >= 75);

        const evalInput = isHighValue
          ? { ...target.evaluationInput, isHighValueCandidate: true }
          : target.evaluationInput;

        const evalRes = this.filterEngine.evaluate(evalInput, {
          settings,
          isWhitelisted: this.whitelistManager.isWhitelisted(evalInput.identity),
          isManuallyRestored: this.restoreController.isManuallyRestored(evalInput.identity)
        });

        const fingerprint = `${settings.enabled}|${settings.ignoredRuleIds.join(',')}|${evalInput.text}`;
        const applied = this.hideController.applyDecision(
          target.element,
          evalInput.identity,
          evalRes,
          fingerprint
        );

        if (
          applied.changed &&
          (applied.appliedAction === 'BLOCK' || applied.appliedAction === 'COLLAPSE')
        ) {
          await this.restoreController.recordHiddenItem(evalInput.identity, evalRes);
          if (!this.live()) return {scannedCount:0,assessments:[]};
        }
      }

      // 插件暂停时同时恢复排序与岗位标记，完全还原 BOSS 原始页面展示
      if (!settings.enabled) {
        this.rankingController.restoreOriginalOrder(this.trackedCandidateElements);
        this.rankingController.clearAllBadges(this.trackedCandidateElements);
        this.latestAssessments = rankableJobs.map((r) => r.assessment);
      } else {
        const ranked = this.rankingController.applyLocalRankingAndBadges(rankableJobs, sortMode);
        this.latestAssessments = ranked.map((r) => r.assessment);
      }

      await this.toolbar?.refresh();

      return {
        scannedCount: domTargets.length,
        assessments: this.latestAssessments
      };
    } finally {
      this.isScanning = false;
      if (this.pendingRescan && this.started) {
        this.pendingRescan = false;
        void this.scanAndApply().catch(err=>failed('content','scan',err));
      }
    }
  }

  public getLatestAssessments(): JobDiscoveryAssessment[] {
    return [...this.latestAssessments];
  }

  private bindControllerHooks(): void {
    this.hideController.setHooks({
      onManualRestore: (identity) => {
        const key = identity.id ?? identity.sessionKey;
        if (key) {
          void this.restoreController.restoreSingle(key).catch(err=>failed('content','scan',err));
        }
      },
      onWhitelistRecruiter: (identity) => {
        if (identity.recruiterId) {
          const label = identity.recruiterName || identity.companyName || identity.recruiterId;
          void this.restoreController.whitelistRecruiterAndRestore(identity.recruiterId, label).catch(err=>failed('content','scan',err));
        }
      },
      onIgnoreRule: (ruleId) => {
        const curr = this.store.getFilterSettings();
        if (!curr.ignoredRuleIds.includes(ruleId)) {
          void this.store.updateFilterSettings({
            ignoredRuleIds: [...curr.ignoredRuleIds, ruleId]
          }).catch(err=>failed('storage','write',err));
        }
      }
    });
  }

  private handleSpaRouteTransition(nextHref: string): void {
    if (!this.live() || nextHref === this.lastObservedHref) return;
    record('content','route','navigate');
    this.lastObservedHref = nextHref;
    // 路由切换时还原旧列表容器样式，随后防抖重扫新路由下渲染的岗位节点
    const disconnectedCards = this.trackedCandidateElements.filter((el) => !el.isConnected);
    if (disconnectedCards.length > 0) {
      this.rankingController.restoreOriginalOrder(disconnectedCards);
    }
    this.scheduleDebouncedScan();
  }

  private scheduleDebouncedScan(): void {
    if (this.debounceTimer) {
      clearTimeout(this.debounceTimer);
    }
    this.debounceTimer = setTimeout(() => {
      this.debounceTimer = null;
      void this.scanAndApply().catch(err=>failed('content','scan',err));
    }, 120);
  }

  private isInternalPluginNode(node: Node): boolean {
    if (!(node instanceof HTMLElement)) return false;
    return (
      node.id === 'jobshield-floating-toolbar-host' ||
      node.hasAttribute('data-jobshield-host') ||
      node.hasAttribute('data-jobshield-discovery-host') ||
      Boolean(
        node.closest(
          '[data-jobshield-host="true"], [data-jobshield-discovery-host="true"], #jobshield-floating-toolbar-host'
        )
      )
    );
  }

  private bindExtensionMessageChannel(): void {
    try {
      if (this.runtimeMessageListener || typeof chrome==='undefined') return;
      this.channel = chrome.runtime?.onMessage;
      if (!this.channel) return;
      this.runtimeMessageListener = (msg, _sender, sendResponse) => {
        if (!this.live()) return false;
        if (msg?.type === 'JOBSHIELD_QUERY_PAGE_ASSESSMENTS') {
          try { sendResponse({ok:true, items:this.latestAssessments}); }
          catch(err){failed('runtime','sendResponse',err)}
          return false;
        }
        return false;
      };
      this.channel.addListener(this.runtimeMessageListener);
      record('runtime','bind','onMessage');
    } catch(err) {
      failed('runtime','onMessage',err);
    }
  }
}

if (
  typeof window !== 'undefined' &&
  typeof document !== 'undefined' &&
  (window.location?.hostname?.endsWith('zhipin.com') ||
    document.documentElement?.hasAttribute('data-jobshield-testbench'))
) {
  const scope = globalThis as typeof globalThis & {__jobShieldRuntime?:JobShieldRuntime};
  try {
    if (scope.__jobShieldRuntime) record('content','duplicate','init');
    else {
      scope.__jobShieldRuntime = new JobShieldRuntime();
      void scope.__jobShieldRuntime.start().catch(err=>failed('content','init',err));
    }
  } catch(err){failed('content','init',err)}
}
