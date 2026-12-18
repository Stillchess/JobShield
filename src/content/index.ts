import type { JobDiscoveryAssessment } from '../types/discovery';
import { scanBossDomTargets } from '../core/dom/boss-adapter';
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

/**
 * JobShield Content Script 核心运行时协调器：
 * 串联风险拦截引擎、无损可恢复隐藏控制器、白名单、优质岗位三分离评估器与本地无损排序器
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

  private toolbar: PageToolbar | null = null;
  private observer: MutationObserver | null = null;
  private debounceTimer: ReturnType<typeof setTimeout> | null = null;
  private isScanning = false;
  private latestAssessments: JobDiscoveryAssessment[] = [];
  private readonly mountToolbarFlag: boolean;
  private readonly observeMutationsFlag: boolean;

  constructor(options?: JobShieldRuntimeOptions) {
    this.doc = options?.doc ?? document;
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

  public async start(): Promise<void> {
    await this.store.hydrate();

    if (this.mountToolbarFlag) {
      this.toolbar = new PageToolbar({
        store: this.store,
        restoreController: this.restoreController,
        whitelistManager: this.whitelistManager,
        getAssessments: () => this.latestAssessments
      });
      this.toolbar.mount(this.doc);
    }

    await this.scanAndApply();

    // 监听用户修改设置、偏好、白名单或本地排序方式 -> 立即生效！
    this.store.subscribe((changedKeys) => {
      // 避免扫描过程中写入 hiddenRecords 引发递归重入
      if (this.isScanning && changedKeys.length === 1 && changedKeys[0] === 'hiddenRecords') {
        return;
      }
      void this.scanAndApply();
    });

    if (this.observeMutationsFlag && this.doc.body) {
      this.observer = new MutationObserver((mutations) => {
        if (this.isScanning) return;
        const hasExternalChange = mutations.some((m) => !this.isInternalPluginNode(m.target));
        if (!hasExternalChange) return;
        this.scheduleDebouncedScan();
      });

      this.observer.observe(this.doc.body, {
        childList: true,
        subtree: true
      });
    }

    this.bindExtensionMessageChannel();
  }

  public stop(): void {
    if (this.debounceTimer) {
      clearTimeout(this.debounceTimer);
      this.debounceTimer = null;
    }
    this.observer?.disconnect();
    this.observer = null;
    this.toolbar?.unmount();
    this.toolbar = null;
  }

  /**
   * 扫描当前页面已加载的真实可见节点并应用风险过滤与优质岗位评估排序
   */
  public async scanAndApply(): Promise<{
    scannedCount: number;
    assessments: JobDiscoveryAssessment[];
  }> {
    this.isScanning = true;
    try {
      const settings = this.store.getFilterSettings();
      const preferences = this.store.getUserPreferences();
      const { sortMode } = this.store.getDiscoveryState();

      // 若用户暂停了自动过滤，立即清理现有自动拦截视觉状态（不继续拦截）
      if (!settings.enabled) {
        this.hideController.clearAll();
      }

      // 1. 扫描所有可识别的页面内容（岗位卡片、详情区、沟通招呼）
      const pathname = this.doc.defaultView?.location?.pathname ?? '';
      const domTargets = scanBossDomTargets(this.doc, pathname);

      // 2. 先对当前已加载岗位列表进行优质岗位发现评估（提取优质岗位保护信号）
      const loadedCandidates = scanLoadedJobCandidates(this.doc);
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

      // 3. 应用智能招聘拦截（岗位卡片、详情页、沟通招呼统一覆盖）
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
        }
      }

      // 4. 应用当前已加载岗位的本地无损排序与三分离评分标签
      const ranked = this.rankingController.applyLocalRankingAndBadges(rankableJobs, sortMode);
      this.latestAssessments = ranked.map((r) => r.assessment);
      await this.toolbar?.refresh();

      return {
        scannedCount: domTargets.length,
        assessments: this.latestAssessments
      };
    } finally {
      this.isScanning = false;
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
          void this.restoreController.restoreSingle(key);
        }
      },
      onWhitelistRecruiter: (identity) => {
        if (identity.recruiterId) {
          const label = identity.recruiterName || identity.companyName || identity.recruiterId;
          void this.restoreController.whitelistRecruiterAndRestore(identity.recruiterId, label);
        }
      },
      onIgnoreRule: (ruleId) => {
        const curr = this.store.getFilterSettings();
        if (!curr.ignoredRuleIds.includes(ruleId)) {
          void this.store.updateFilterSettings({
            ignoredRuleIds: [...curr.ignoredRuleIds, ruleId]
          });
        }
      }
    });
  }

  private scheduleDebouncedScan(): void {
    if (this.debounceTimer) {
      clearTimeout(this.debounceTimer);
    }
    this.debounceTimer = setTimeout(() => {
      this.debounceTimer = null;
      void this.scanAndApply();
    }, 120);
  }

  private isInternalPluginNode(node: Node): boolean {
    if (!(node instanceof HTMLElement)) return false;
    return (
      node.id === 'jobshield-floating-toolbar-host' ||
      node.hasAttribute('data-jobshield-host') ||
      node.hasAttribute('data-jobshield-discovery-host') ||
      Boolean(node.closest('[data-jobshield-host="true"], [data-jobshield-discovery-host="true"], #jobshield-floating-toolbar-host'))
    );
  }

  private bindExtensionMessageChannel(): void {
    if (typeof chrome !== 'undefined' && chrome.runtime?.onMessage) {
      chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
        if (msg?.type === 'JOBSHIELD_QUERY_PAGE_ASSESSMENTS') {
          sendResponse({
            ok: true,
            items: this.latestAssessments
          });
          return true;
        }
        return false;
      });
    }
  }
}

if (
  typeof window !== 'undefined' &&
  typeof document !== 'undefined' &&
  (window.location?.hostname?.endsWith('zhipin.com') ||
    document.documentElement?.hasAttribute('data-jobshield-testbench'))
) {
  const runtime = new JobShieldRuntime();
  void runtime.start();
}
