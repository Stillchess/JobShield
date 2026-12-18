import { failed, record, watchErrors } from '../core/diagnostics';
import type {
  BossNativeSearchCriteria,
  DiscoveryPageSnapshot,
  JobDiscoveryAssessment
} from '../types/discovery';
import { scanBossDomTargets } from '../core/dom/boss-adapter';
import { waitForRecruitmentDomReady } from '../core/dom/spa-observer';
import { LocalStore } from '../core/storage/local-store';
import { DiscoverySessionStore } from '../features/discovery/discovery-store';
import { JobMatcher } from '../features/discovery/job-matcher';
import {
  JobRankingController,
  type RankableDomJob
} from '../features/discovery/job-ranking';
import {
  activateDiscoveredJobInPage,
  observeNativeBossJobActions,
  type JobActivationAction,
  type JobActivationResult
} from '../features/discovery/native-job-bridge';
import {
  applyConfirmedBossSearch,
  type ApplyBossSearchResult
} from '../features/discovery/search-assistant';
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

interface RuntimeMessagePayload {
  type?: string;
  jobId?: string;
  action?: JobActivationAction;
  criteria?: BossNativeSearchCriteria;
}

type RuntimeMessageHandler = (
  msg: RuntimeMessagePayload,
  sender: chrome.runtime.MessageSender,
  sendResponse: (response: unknown) => void
) => boolean;

/**
 * JobShield Content Script 核心运行时协调器（JobShield 2.1）：
 * - 打开 BOSS 页面自动加载偏好、等待岗位容器就绪、增量识别真实岗位并自动在右侧发现中心展示结果
 * - 建立稳定岗位 ID 与原生岗位卡片/真实职位详情链接的双向关联，衔接 BOSS 原生“立即沟通”
 * - 支持用户确认后的 BOSS 原生搜索框与筛选控件辅助填写
 * - 完整管理 store.subscribe、discoveryStore、MutationObserver、SPA 路由切换、BFCache 与消息通道清理
 */
export class JobShieldRuntime {
  public readonly doc: Document;
  public readonly store: LocalStore;
  public readonly discoveryStore: DiscoverySessionStore;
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
  private detachNativeActions: (() => void) | null = null;
  private runtimeMessageListener: RuntimeMessageHandler | null = null;
  private popstateListener: (() => void) | null = null;
  private hashchangeListener: (() => void) | null = null;
  private lastObservedHref = '';
  private lastObservedRouteKey = '';
  private debounceTimer: ReturnType<typeof setTimeout> | null = null;
  private isScanning = false;
  private pendingRescan = false;
  private scanEpoch = 0;
  private started = false;
  private readonly lifetime = new AbortController();
  private detachErrors?: () => void;
  private channel?: typeof chrome.runtime.onMessage;
  private hasIdentity = false;
  private readonly onHide = (event: PageTransitionEvent) => {
    if (!event.persisted) this.stop();
  };
  private readonly onShow = (event: PageTransitionEvent) => {
    if (event.persisted) {
      this.live();
    }
  };
  private live(): boolean {
    if (this.lifetime.signal.aborted) return false;
    try {
      if (this.hasIdentity && !chrome.runtime.id) {
        throw new Error('Extension context invalidated');
      }
      return true;
    } catch (err) {
      failed('runtime', 'identity', err);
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
    this.discoveryStore = new DiscoverySessionStore();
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

  public getDiscoverySnapshot(): DiscoveryPageSnapshot {
    return this.discoveryStore.getSnapshot();
  }

  public activateDiscoveredJob(
    jobId: string,
    action: JobActivationAction = 'locate_or_open'
  ): JobActivationResult {
    return activateDiscoveredJobInPage(this.doc, this.discoveryStore, jobId, { action });
  }

  public applyBossSearchPlan(
    criteria: BossNativeSearchCriteria,
    allowPublicSearchUrlNavigation = true
  ): ApplyBossSearchResult {
    return applyConfirmedBossSearch(this.doc, criteria, {
      allowPublicSearchUrlNavigation
    });
  }

  private getCurrentRouteInfo(): { href: string; routeKey: string; pathname: string } {
    const loc = this.doc.defaultView?.location;
    const pathname = loc?.pathname ?? '/';
    const search = loc?.search ?? '';
    const href = loc?.href ?? '';
    return {
      href,
      routeKey: `${pathname}${search}`,
      pathname
    };
  }

  public async start(): Promise<void> {
    if (this.started || this.lifetime.signal.aborted) {
      record('content', 'duplicate', 'init');
      return;
    }
    this.started = true;
    this.detachErrors = watchErrors(this.doc.defaultView ?? this.doc, 'content', () => this.stop());
    this.doc.defaultView?.addEventListener('pagehide', this.onHide);
    this.doc.defaultView?.addEventListener('pageshow', this.onShow);
    record('content', 'start', 'init');
    try {
      this.hasIdentity = typeof chrome !== 'undefined' && !!chrome.runtime?.id;
      await this.initialize();
    } catch (err) {
      failed('content', 'init', err);
      this.stop();
    }
  }

  private async initialize() {
    try {
      await this.store.hydrate();
      this.lastHydrateError = null;
    } catch (err) {
      this.lastHydrateError = err instanceof Error ? err : new Error(String(err));
      failed('storage', 'hydrate', err);
    }
    if (!this.live()) return;

    const initialRoute = this.getCurrentRouteInfo();
    this.lastObservedHref = initialRoute.href;
    this.lastObservedRouteKey = initialRoute.routeKey;
    this.discoveryStore.setLifecycle('waiting-dom', initialRoute.routeKey, initialRoute.pathname);

    if (this.mountToolbarFlag) {
      this.toolbar = new PageToolbar({
        store: this.store,
        discoveryStore: this.discoveryStore,
        restoreController: this.restoreController,
        whitelistManager: this.whitelistManager,
        getAssessments: () => this.latestAssessments,
        onActivateJob: (jobId, action) => this.activateDiscoveredJob(jobId, action),
        onManualRefresh: async () => {
          await this.scanAndApply();
        },
        onApplyBossSearch: (criteria) => this.applyBossSearchPlan(criteria, true)
      });
      this.toolbar.mount(this.doc);
    }

    this.detachNativeActions = observeNativeBossJobActions(this.doc, this.discoveryStore);

    // 若动态 SPA 首屏尚未渲染完岗位容器，轻量等待首批节点就绪（不阻塞已就绪文档）
    await waitForRecruitmentDomReady(this.doc, {
      signal: this.lifetime.signal,
      timeoutMs: this.observeMutationsFlag ? 600 : 0
    });
    if (!this.live()) return;

    await this.scanAndApply();
    if (!this.live()) return;

    // 监听用户修改设置、求职偏好、白名单或本地排序方式 -> 立即重新评估当前已加载岗位并自动更新发现中心！
    this.unsubscribeStore = this.store.subscribe((changedKeys) => {
      if (this.isScanning && changedKeys.length === 1 && changedKeys[0] === 'hiddenRecords') {
        return;
      }
      void this.scanAndApply().catch((err) => failed('content', 'scan', err));
    });

    if (this.observeMutationsFlag && this.doc.body) {
      this.observer = new MutationObserver((mutations) => {
        if (!this.live() || this.isScanning) return;
        const hasExternalChange = mutations.some((m) => {
          if (this.isInternalPluginNode(m.target)) return false;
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

      record('observer', 'bind', 'watch');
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
   * 停止页面运行时：清理所有定时器、MutationObserver、Store 订阅、路由监听、发现会话与视觉注入状态
   */
  public stop(): void {
    if (this.lifetime.signal.aborted) return;
    this.started = false;
    this.pendingRescan = false;
    this.scanEpoch += 1;
    this.lifetime.abort();
    this.detachErrors?.();
    this.doc.defaultView?.removeEventListener('pagehide', this.onHide);
    this.doc.defaultView?.removeEventListener('pageshow', this.onShow);
    record('content', 'stop', 'dispose');
    if (this.observer) record('observer', 'unbind', 'watch');
    if (this.debounceTimer) {
      clearTimeout(this.debounceTimer);
      this.debounceTimer = null;
    }

    this.observer?.disconnect();
    this.observer = null;

    this.detachNativeActions?.();
    this.detachNativeActions = null;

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
        record('runtime', 'unbind', 'onMessage');
      }
    } catch (err) {
      failed('runtime', 'dispose', err);
    }
    this.runtimeMessageListener = null;
    this.channel = undefined;
    this.latestAssessments = [];

    this.toolbar?.unmount();
    this.toolbar = null;

    this.doc
      .querySelectorAll<HTMLElement>('[data-jobshield-active-target="true"]')
      .forEach((el) => el.removeAttribute('data-jobshield-active-target'));

    this.hideController.clearAll();
    if (this.trackedCandidateElements.length > 0) {
      this.rankingController.restoreOriginalOrder(this.trackedCandidateElements);
      this.rankingController.clearAllBadges(this.trackedCandidateElements);
      this.trackedCandidateElements = [];
    }

    this.discoveryStore.clearAll();

    if (this.ownsStore) {
      this.store.dispose();
    }

    this.started = false;
  }

  /**
   * 增量扫描当前页面已加载的真实可见节点并应用风险过滤、轻量岗位匹配标记、本地排序与发现中心实时推送
   */
  public async scanAndApply(): Promise<{
    scannedCount: number;
    assessments: JobDiscoveryAssessment[];
  }> {
    if (!this.live()) return { scannedCount: 0, assessments: [] };
    if (this.isScanning) {
      this.pendingRescan = true;
      return {
        scannedCount: 0,
        assessments: this.latestAssessments
      };
    }

    const activeEpoch = ++this.scanEpoch;
    this.isScanning = true;
    const { routeKey, pathname } = this.getCurrentRouteInfo();

    try {
      if (this.discoveryStore.getSnapshot().totalCount === 0) {
        this.discoveryStore.setLifecycle('scanning', routeKey, pathname);
      }

      const settings = this.store.getFilterSettings();
      const preferences = this.store.getUserPreferences();
      const { sortMode } = this.store.getDiscoveryState();

      // 若用户暂停了自动防护，立即恢复原始页面显示（清理拦截、排序与卡片高亮）
      if (!settings.enabled) {
        this.hideController.clearAll();
      }

      const domTargets = scanBossDomTargets(this.doc, pathname);

      const { rankableJobs, trackedElements } = this.discoveryStore.ingestDomScan({
        doc: this.doc,
        route: routeKey,
        pathname,
        preferences,
        settings,
        jobMatcher: this.jobMatcher,
        resolveEvalFlags: (identity) => ({
          isWhitelisted: this.whitelistManager.isWhitelisted(identity),
          isManuallyRestored: this.restoreController.isManuallyRestored(identity)
        })
      });

      if (!this.live() || activeEpoch !== this.scanEpoch) {
        return { scannedCount: 0, assessments: [] };
      }

      this.trackedCandidateElements = trackedElements;
      const candidateByElement = new Map<HTMLElement, RankableDomJob>();
      for (const entry of rankableJobs) {
        candidateByElement.set(entry.element, entry);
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
          if (!this.live() || activeEpoch !== this.scanEpoch) {
            return { scannedCount: 0, assessments: [] };
          }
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

      if (!this.live() || activeEpoch !== this.scanEpoch) {
        return { scannedCount: 0, assessments: [] };
      }

      await this.toolbar?.refresh();
      this.notifyExtensionDiscoveryUpdated();

      return {
        scannedCount: domTargets.length,
        assessments: this.latestAssessments
      };
    } catch (err) {
      this.discoveryStore.setError(err, routeKey);
      failed('content', 'scan', err);
      return {
        scannedCount: 0,
        assessments: this.latestAssessments
      };
    } finally {
      this.isScanning = false;
      if (this.pendingRescan && this.started && this.live()) {
        this.pendingRescan = false;
        void this.scanAndApply().catch((err) => failed('content', 'scan', err));
      }
    }
  }

  public getLatestAssessments(): JobDiscoveryAssessment[] {
    return [...this.latestAssessments];
  }

  private notifyExtensionDiscoveryUpdated(): void {
    if (!this.hasIdentity || !this.live()) return;
    try {
      if (typeof chrome !== 'undefined' && chrome.runtime?.id && chrome.runtime.sendMessage) {
        const p = chrome.runtime.sendMessage({ type: 'JOBSHIELD_DISCOVERY_UPDATED' });
        if (p && typeof p.catch === 'function') {
          void p.catch(() => {
            // Popup 未打开时无接收端属于正常情况
          });
        }
      }
    } catch {
      // 忽略无 Popup 监听场景
    }
  }

  private bindControllerHooks(): void {
    this.hideController.setHooks({
      onManualRestore: (identity) => {
        const key = identity.id ?? identity.sessionKey;
        if (key) {
          void this.restoreController
            .restoreSingle(key)
            .catch((err) => failed('content', 'scan', err));
        }
      },
      onWhitelistRecruiter: (identity) => {
        if (identity.recruiterId) {
          const label = identity.recruiterName || identity.companyName || identity.recruiterId;
          void this.restoreController
            .whitelistRecruiterAndRestore(identity.recruiterId, label)
            .catch((err) => failed('content', 'scan', err));
        }
      },
      onIgnoreRule: (ruleId) => {
        const curr = this.store.getFilterSettings();
        if (!curr.ignoredRuleIds.includes(ruleId)) {
          void this.store
            .updateFilterSettings({
              ignoredRuleIds: [...curr.ignoredRuleIds, ruleId]
            })
            .catch((err) => failed('storage', 'write', err));
        }
      }
    });
  }

  private handleSpaRouteTransition(nextHref: string): void {
    if (!this.live() || nextHref === this.lastObservedHref) return;
    record('content', 'route', 'navigate');
    this.lastObservedHref = nextHref;

    const { routeKey, pathname } = this.getCurrentRouteInfo();
    const routeChanged = routeKey !== this.lastObservedRouteKey;
    this.lastObservedRouteKey = routeKey;

    if (routeChanged) {
      // 页面路径或搜索查询参数切换（例如切换城市、搜索关键词或切到聊天页）：取消旧扫描批次并清理上一页旧岗位
      this.scanEpoch += 1;
      if (this.trackedCandidateElements.length > 0) {
        this.rankingController.restoreOriginalOrder(this.trackedCandidateElements);
        this.trackedCandidateElements = [];
      }
      this.latestAssessments = [];
      this.discoveryStore.resetForRoute(routeKey, pathname);
    } else {
      const disconnectedCards = this.trackedCandidateElements.filter((el) => !el.isConnected);
      if (disconnectedCards.length > 0) {
        this.rankingController.restoreOriginalOrder(disconnectedCards);
      }
    }
    this.scheduleDebouncedScan();
  }

  private scheduleDebouncedScan(): void {
    if (this.debounceTimer) {
      clearTimeout(this.debounceTimer);
    }
    this.debounceTimer = setTimeout(() => {
      this.debounceTimer = null;
      void this.scanAndApply().catch((err) => failed('content', 'scan', err));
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
      if (this.runtimeMessageListener || typeof chrome === 'undefined') return;
      this.channel = chrome.runtime?.onMessage;
      if (!this.channel) return;
      this.runtimeMessageListener = (msg, _sender, sendResponse) => {
        if (!this.live()) return false;
        try {
          if (msg?.type === 'JOBSHIELD_QUERY_PAGE_ASSESSMENTS') {
            sendResponse({
              ok: true,
              items: this.latestAssessments,
              snapshot: this.discoveryStore.getSnapshot()
            });
            return false;
          }
          if (msg?.type === 'JOBSHIELD_ACTIVATE_DISCOVERED_JOB' && typeof msg.jobId === 'string') {
            const result = this.activateDiscoveredJob(msg.jobId, msg.action ?? 'locate_or_open');
            sendResponse({ ok: true, result });
            return false;
          }
          if (msg?.type === 'JOBSHIELD_MANUAL_RESCAN') {
            void this.scanAndApply()
              .then(() => {
                sendResponse({
                  ok: true,
                  snapshot: this.discoveryStore.getSnapshot()
                });
              })
              .catch((err) => {
                failed('content', 'scan', err);
                sendResponse({ ok: false });
              });
            return true;
          }
          if (msg?.type === 'JOBSHIELD_APPLY_BOSS_SEARCH' && msg.criteria) {
            const result = this.applyBossSearchPlan(msg.criteria, true);
            sendResponse({ ok: true, result });
            return false;
          }
        } catch (err) {
          failed('runtime', 'sendResponse', err);
        }
        return false;
      };
      this.channel.addListener(this.runtimeMessageListener);
      record('runtime', 'bind', 'onMessage');
    } catch (err) {
      failed('runtime', 'onMessage', err);
    }
  }
}

if (
  typeof window !== 'undefined' &&
  typeof document !== 'undefined' &&
  (window.location?.hostname?.endsWith('zhipin.com') ||
    document.documentElement?.hasAttribute('data-jobshield-testbench'))
) {
  const scope = globalThis as typeof globalThis & { __jobShieldRuntime?: JobShieldRuntime };
  try {
    if (scope.__jobShieldRuntime) record('content', 'duplicate', 'init');
    else {
      scope.__jobShieldRuntime = new JobShieldRuntime();
      void scope.__jobShieldRuntime.start().catch((err) => failed('content', 'init', err));
    }
  } catch (err) {
    failed('content', 'init', err);
  }
}
