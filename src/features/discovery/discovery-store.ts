import type {
  DiscoveredJobRecord,
  DiscoveredJobStatus,
  DiscoveryCategoryFilter,
  DiscoveryLifecycleStatus,
  DiscoveryPageSnapshot,
  JobCandidate,
  JobDiscoveryAssessment,
  UserPreferences
} from '../../types/discovery';
import type { ContentIdentity } from '../../types/risk';
import type { FilterSettings } from '../../types/state';
import { queryUniqueJobCardElements } from '../../core/dom/boss-adapter';
import {
  computeNativeJobCardDigest,
  extractCandidateFromCardElement
} from './job-candidate';
import { JobMatcher } from './job-matcher';
import type { RankableDomJob } from './job-ranking';
import { serializePreferencesForCompare } from './preference-model';

export interface EvalContextFlags {
  isWhitelisted: boolean;
  isManuallyRestored: boolean;
}

export interface IngestScanOptions {
  doc: Document;
  route: string;
  pathname: string;
  preferences: UserPreferences;
  settings: FilterSettings;
  jobMatcher: JobMatcher;
  resolveEvalFlags: (identity: ContentIdentity) => EvalContextFlags;
}

export interface IngestScanResult {
  rankableJobs: RankableDomJob[];
  trackedElements: HTMLElement[];
  snapshot: DiscoveryPageSnapshot;
}

interface StoredJobEntry {
  key: string;
  digest: string;
  contextSignature: string;
  nativeElement: HTMLElement | null;
  record: DiscoveredJobRecord;
}

export type DiscoveryStoreListener = (snapshot: DiscoveryPageSnapshot) => void;

export function classifyBossPageSupport(
  pathname: string,
  hasDetectedCards: boolean
): { supported: boolean; reason: string | null } {
  if (hasDetectedCards) {
    return { supported: true, reason: null };
  }
  const normalized = pathname.trim().toLowerCase();
  if (normalized.startsWith('/web/geek/chat')) {
    return {
      supported: false,
      reason:
        '当前为 BOSS 沟通聊天页面，暂不提供岗位列表发现（聊天防诈保护正常运行中）。请打开「职位」或「推荐」页面自动发现岗位。'
    };
  }
  if (
    normalized.startsWith('/web/geek/resume') ||
    normalized.startsWith('/web/geek/user') ||
    normalized.startsWith('/web/user')
  ) {
    return {
      supported: false,
      reason: '当前为个人简历/账户中心页面，暂不支持岗位列表发现。'
    };
  }
  return { supported: true, reason: null };
}

export function isHighMatchSafeJob(record: DiscoveredJobRecord): boolean {
  return (
    record.matchScore !== null &&
    record.matchScore >= 75 &&
    !record.assessment.excludedHit &&
    record.assessment.riskAction === 'PASS' &&
    record.riskScore === 0
  );
}

export function filterDiscoveredJobsByCategory(
  jobs: readonly DiscoveredJobRecord[],
  category: DiscoveryCategoryFilter
): DiscoveredJobRecord[] {
  const visible = jobs.filter((j) => j.isVisible);
  switch (category) {
    case 'all':
      return visible;
    case 'high_match':
      return visible.filter((j) => isHighMatchSafeJob(j));
    case 'mid_low_match':
      return visible.filter(
        (j) =>
          (j.matchScore !== null && (j.matchScore < 75 || Boolean(j.assessment.excludedHit))) ||
          (j.matchScore === null && j.riskScore === 0)
      );
    case 'risk':
      return visible.filter((j) => j.riskScore > 0 || j.assessment.riskAction !== 'PASS');
    case 'incomplete':
      return visible.filter(
        (j) => j.qualityScore < 65 || j.assessment.candidate.missingFields.length >= 4
      );
    case 'new_only':
      return visible.filter((j) => j.status === 'new');
  }
}

function buildRecordFromAssessment(
  key: string,
  candidate: JobCandidate,
  assessment: JobDiscoveryAssessment,
  route: string,
  discoveredAt: number,
  now: number,
  status: DiscoveredJobStatus,
  hasLiveElement: boolean
): DiscoveredJobRecord {
  const combinedReasons = [
    ...assessment.recommendationReasons,
    ...assessment.matchReasons
  ].filter((item, idx, arr) => Boolean(item) && arr.indexOf(item) === idx);

  return {
    id: key,
    source: 'boss',
    title: candidate.title ?? '未提供岗位名称',
    salary:
      candidate.salaryText ??
      (candidate.salaryStatus === 'font_obfuscated' ? '薪资受平台字体保护' : '薪资未公开'),
    company: candidate.companyName ?? '企业未提供',
    location: candidate.city ?? '地区未提供',
    matchScore: assessment.jobMatchScore,
    qualityScore: assessment.jobQualityScore,
    riskScore: assessment.jobRiskScore,
    reasons: combinedReasons,
    mismatchReasons: [...assessment.mismatchReasons],
    warnings: [...assessment.riskWarnings],
    detailUrl: candidate.detailUrl ?? null,
    pageRoute: route,
    discoveredAt,
    lastSeenAt: now,
    status,
    hasLiveElement,
    isVisible: hasLiveElement,
    assessment
  };
}

/**
 * 岗位发现会话状态仓库（JobShield 2.1）：
 * 1. 稳定岗位 ID 去重与页面重渲染自动重绑原生 DOM 节点（绝不因滚动加载或重渲染丢失状态或泄漏已卸载节点）
 * 2. 原生内容摘要 (contentDigest) + 评分上下文签名增量缓存：未发生变化的岗位卡片直接命中缓存，避免重复提取与评分
 * 3. 明确维护发现状态流转（idle / waiting-dom / scanning / ready / partial / empty / unsupported / error）
 * 4. 实时通知发现中心 UI 自动渲染，无需用户手动点击“生成列表”
 */
export class DiscoverySessionStore {
  private readonly entries = new Map<string, StoredJobEntry>();
  private keyByElement = new WeakMap<HTMLElement, { key: string; digest: string }>();
  private readonly listeners = new Set<DiscoveryStoreListener>();

  private lifecycle: DiscoveryLifecycleStatus = 'idle';
  private currentRoute = '';
  private pageSupported = true;
  private unsupportedReason: string | null = null;
  private errorMessage: string | null = null;
  private lastUpdatedAt: number | null = null;
  private completedInitialBatch = false;

  private fullEvaluationCount = 0;
  private cacheHitCount = 0;

  public subscribe(listener: DiscoveryStoreListener): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  public getStats(): { fullEvaluations: number; cacheHits: number; storedCount: number } {
    return {
      fullEvaluations: this.fullEvaluationCount,
      cacheHits: this.cacheHitCount,
      storedCount: this.entries.size
    };
  }

  public setLifecycle(
    nextStatus: DiscoveryLifecycleStatus,
    route?: string,
    pathname?: string
  ): void {
    if (route !== undefined) {
      this.currentRoute = route;
    }
    if (pathname !== undefined) {
      const support = classifyBossPageSupport(pathname, this.getVisibleRecords().length > 0);
      this.pageSupported = support.supported;
      this.unsupportedReason = support.reason;
    }
    if (nextStatus !== 'error') {
      this.errorMessage = null;
    }
    this.lifecycle = nextStatus;
    this.notify();
  }

  public setError(error: unknown, route?: string): void {
    if (route !== undefined) {
      this.currentRoute = route;
    }
    this.lifecycle = 'error';
    this.errorMessage = error instanceof Error ? error.message : String(error);
    this.lastUpdatedAt = Date.now();
    this.notify();
  }

  /**
   * 页面路由切换或运行时销毁时：释放所有旧页面岗位与原生 DOM 引用，杜绝跨页脏数据与内存泄漏
   */
  public resetForRoute(nextRoute: string, pathname = ''): void {
    for (const entry of this.entries.values()) {
      entry.nativeElement = null;
    }
    this.entries.clear();
    this.keyByElement = new WeakMap<HTMLElement, { key: string; digest: string }>();
    this.currentRoute = nextRoute;
    this.completedInitialBatch = false;
    this.errorMessage = null;
    const support = classifyBossPageSupport(pathname, false);
    this.pageSupported = support.supported;
    this.unsupportedReason = support.reason;
    this.lifecycle = support.supported ? 'scanning' : 'unsupported';
    this.lastUpdatedAt = Date.now();
    this.notify();
  }

  public clearAll(): void {
    for (const entry of this.entries.values()) {
      entry.nativeElement = null;
    }
    this.entries.clear();
    this.keyByElement = new WeakMap<HTMLElement, { key: string; digest: string }>();
    this.listeners.clear();
    this.completedInitialBatch = false;
    this.lifecycle = 'idle';
    this.errorMessage = null;
  }

  /**
   * 获取指定岗位当前存活的原生卡片节点；若原节点已从文档卸载，尝试通过稳定 data-jobshield-job-key 在当前文档就地找回，
   * 若确实不存在则自动清理失效引用并标记 unavailable
   */
  public resolveLiveElement(jobId: string, doc?: Document): HTMLElement | null {
    const entry = this.entries.get(jobId);
    if (!entry) return null;

    if (entry.nativeElement && entry.nativeElement.isConnected) {
      return entry.nativeElement;
    }

    // 原节点已被框架重渲染替换，尝试通过稳定标记属性在当前文档重新关联
    if (doc) {
      const candidates = doc.querySelectorAll<HTMLElement>('[data-jobshield-job-key]');
      for (const el of Array.from(candidates)) {
        if (el.getAttribute('data-jobshield-job-key') === jobId && el.isConnected) {
          entry.nativeElement = el;
          entry.record.hasLiveElement = true;
          entry.record.isVisible = true;
          if (entry.record.status === 'unavailable') {
            entry.record.status = 'analyzed';
          }
          return el;
        }
      }
    }

    // 确认原节点已卸载且页面中不存在对应卡片 -> 清理失效 DOM 引用
    entry.nativeElement = null;
    entry.record.hasLiveElement = false;
    if (!entry.record.detailUrl) {
      entry.record.status = 'unavailable';
    }
    return null;
  }

  public getRecord(jobId: string): DiscoveredJobRecord | null {
    const entry = this.entries.get(jobId);
    return entry ? { ...entry.record } : null;
  }

  public markJobStatus(jobId: string, status: DiscoveredJobStatus): void {
    const entry = this.entries.get(jobId);
    if (!entry) return;
    if (entry.record.status !== status) {
      entry.record.status = status;
      this.lastUpdatedAt = Date.now();
      this.notify();
    }
  }

  public ingestDomScan(options: IngestScanOptions): IngestScanResult {
    const { doc, route, pathname, preferences, settings, jobMatcher, resolveEvalFlags } = options;
    const now = Date.now();

    if (this.currentRoute && route && this.currentRoute !== route) {
      // 路由已变更但外部尚未显式重置时，自动隔离旧路由结果
      for (const entry of this.entries.values()) {
        entry.nativeElement = null;
      }
      this.entries.clear();
      this.keyByElement = new WeakMap<HTMLElement, { key: string; digest: string }>();
      this.completedInitialBatch = false;
    }
    this.currentRoute = route;

    const nodes = queryUniqueJobCardElements(doc);
    const baseContextSig = [
      serializePreferencesForCompare(preferences),
      settings.enabled ? '1' : '0',
      settings.autoBlockConfirmedScams ? '1' : '0',
      settings.autoCollapseHighRisk ? '1' : '0',
      settings.showWarnings ? '1' : '0',
      JSON.stringify(settings.categories),
      [...settings.ignoredRuleIds].sort().join(',')
    ].join('||');

    let maxAssignedOrder = -1;
    for (const el of nodes) {
      const attr = el.getAttribute('data-jobshield-orig-order');
      if (attr !== null) {
        const num = Number(attr);
        if (Number.isFinite(num) && num > maxAssignedOrder) {
          maxAssignedOrder = num;
        }
      }
    }

    const seenKeys = new Set<string>();
    const rankableJobs: RankableDomJob[] = [];

    for (const el of nodes) {
      const existingOrderAttr = el.getAttribute('data-jobshield-orig-order');
      let order: number;
      if (existingOrderAttr !== null && Number.isFinite(Number(existingOrderAttr))) {
        order = Number(existingOrderAttr);
      } else {
        maxAssignedOrder += 1;
        order = maxAssignedOrder;
        el.setAttribute('data-jobshield-orig-order', String(order));
      }

      const digest = computeNativeJobCardDigest(el);
      const elemCached = this.keyByElement.get(el);

      // 快速路径 1：同一 DOM 节点且原生内容未变
      if (elemCached && elemCached.digest === digest) {
        const stored = this.entries.get(elemCached.key);
        if (stored) {
          const flags = resolveEvalFlags(stored.record.assessment.candidate.identity);
          const fullContextSig = `${baseContextSig}|wl:${flags.isWhitelisted ? 1 : 0}|rs:${flags.isManuallyRestored ? 1 : 0}`;
          if (stored.contextSignature === fullContextSig) {
            this.cacheHitCount += 1;
            stored.nativeElement = el;
            stored.record.lastSeenAt = now;
            stored.record.hasLiveElement = true;
            stored.record.isVisible = true;
            stored.record.pageRoute = route;
            stored.record.assessment.candidate.originalOrder = order;
            if (stored.record.status === 'unavailable') {
              stored.record.status = 'analyzed';
            }
            if (!seenKeys.has(stored.key)) {
              seenKeys.add(stored.key);
              rankableJobs.push({ element: el, assessment: stored.record.assessment });
            }
            continue;
          }
        }
      }

      // 提取结构化候选岗位并生成稳定/结构化唯一键
      const candidate = extractCandidateFromCardElement(el, order);
      const key =
        candidate.identity.id ??
        candidate.identity.sessionKey ??
        `ephemeral:order_${order}`;

      // 同一页面内重复岗位卡片去重（避免虚拟滚动过渡帧或推荐区重复插入相同岗位）
      if (seenKeys.has(key)) {
        continue;
      }
      seenKeys.add(key);

      const flags = resolveEvalFlags(candidate.identity);
      const fullContextSig = `${baseContextSig}|wl:${flags.isWhitelisted ? 1 : 0}|rs:${flags.isManuallyRestored ? 1 : 0}`;
      const existing = this.entries.get(key);

      // 快速路径 2：框架重新渲染生成了新 DOM 节点，但岗位唯一 ID、原生摘要与偏好上下文均未变化 -> 直接重绑新节点并复用评估结果！
      if (existing && existing.digest === digest && existing.contextSignature === fullContextSig) {
        this.cacheHitCount += 1;
        existing.nativeElement = el;
        existing.record.assessment = {
          ...existing.record.assessment,
          candidate: {
            ...existing.record.assessment.candidate,
            originalOrder: order,
            detailUrl: candidate.detailUrl ?? existing.record.detailUrl
          }
        };
        existing.record.detailUrl = candidate.detailUrl ?? existing.record.detailUrl;
        existing.record.lastSeenAt = now;
        existing.record.hasLiveElement = true;
        existing.record.isVisible = true;
        existing.record.pageRoute = route;
        if (existing.record.status === 'unavailable') {
          existing.record.status = 'analyzed';
        }
        this.keyByElement.set(el, { key, digest });
        rankableJobs.push({ element: el, assessment: existing.record.assessment });
        continue;
      }

      // 完整评估路径：新增岗位、岗位内容发生实质变化、或用户修改了求职偏好/过滤规则
      this.fullEvaluationCount += 1;
      const assessment = jobMatcher.assessCandidate(candidate, preferences, {
        settings,
        isWhitelisted: flags.isWhitelisted,
        isManuallyRestored: flags.isManuallyRestored,
        recordMessageHistory: false
      });

      const preservedStatus: DiscoveredJobStatus = existing
        ? existing.record.status === 'unavailable'
          ? 'analyzed'
          : existing.record.status
        : this.completedInitialBatch
          ? 'new'
          : 'analyzed';

      const discoveredAt = existing ? existing.record.discoveredAt : now;
      const nextRecord = buildRecordFromAssessment(
        key,
        candidate,
        assessment,
        route,
        discoveredAt,
        now,
        preservedStatus,
        true
      );

      this.entries.set(key, {
        key,
        digest,
        contextSignature: fullContextSig,
        nativeElement: el,
        record: nextRecord
      });
      this.keyByElement.set(el, { key, digest });
      rankableJobs.push({ element: el, assessment });
    }

    if (rankableJobs.length > 0) {
      this.completedInitialBatch = true;
    }

    // 清理本轮不再存在于页面 DOM 中的旧岗位节点引用，防止保留脱离文档的失效 HTMLElement
    for (const [key, stored] of this.entries.entries()) {
      if (!seenKeys.has(key)) {
        stored.nativeElement = null;
        stored.record.hasLiveElement = false;
        stored.record.isVisible = false;
        stored.record.status = 'unavailable';
      }
    }

    const support = classifyBossPageSupport(pathname, rankableJobs.length > 0);
    this.pageSupported = support.supported;
    this.unsupportedReason = support.reason;
    this.errorMessage = null;

    if (!support.supported && rankableJobs.length === 0) {
      this.lifecycle = 'unsupported';
    } else if (rankableJobs.length === 0) {
      this.lifecycle = 'empty';
    } else {
      const hasObfuscatedOrPartial = rankableJobs.some(
        (r) =>
          r.assessment.candidate.salaryStatus === 'font_obfuscated' ||
          !r.assessment.candidate.title
      );
      this.lifecycle = hasObfuscatedOrPartial ? 'partial' : 'ready';
    }

    this.lastUpdatedAt = now;
    const snapshot = this.getSnapshot();
    this.notifySnapshot(snapshot);

    return {
      rankableJobs,
      trackedElements: nodes,
      snapshot
    };
  }

  public getVisibleRecords(): DiscoveredJobRecord[] {
    const out: DiscoveredJobRecord[] = [];
    for (const entry of this.entries.values()) {
      if (entry.record.isVisible) {
        out.push({ ...entry.record });
      }
    }
    return out;
  }

  public getSnapshot(): DiscoveryPageSnapshot {
    const visibleJobs = this.getVisibleRecords();
    const highMatchCount = visibleJobs.filter((j) => isHighMatchSafeJob(j)).length;
    const riskCount = visibleJobs.filter(
      (j) => j.riskScore > 0 || j.assessment.riskAction !== 'PASS'
    ).length;
    const newCount = visibleJobs.filter((j) => j.status === 'new').length;
    const incompleteCount = visibleJobs.filter(
      (j) => j.qualityScore < 65 || j.assessment.candidate.missingFields.length >= 4
    ).length;

    return {
      lifecycle: this.lifecycle,
      route: this.currentRoute,
      pageSupported: this.pageSupported,
      unsupportedReason: this.unsupportedReason,
      errorMessage: this.errorMessage,
      totalCount: visibleJobs.length,
      highMatchCount,
      riskCount,
      newCount,
      incompleteCount,
      lastUpdatedAt: this.lastUpdatedAt,
      jobs: visibleJobs
    };
  }

  private notify(): void {
    if (this.listeners.size === 0) return;
    this.notifySnapshot(this.getSnapshot());
  }

  private notifySnapshot(snapshot: DiscoveryPageSnapshot): void {
    for (const listener of Array.from(this.listeners)) {
      listener(snapshot);
    }
  }
}
