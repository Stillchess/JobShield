import type { JobDiscoveryAssessment, SortMode } from '../../types/discovery';
import type { FilterAction } from '../../types/risk';
import { ensurePageStylesInjected } from '../../ui/content/styles';
import {
  DISCOVERY_HOST_ATTR,
  renderDiscoveryWidget
} from '../../ui/content/inline-widgets';

export interface RankableDomJob {
  element: HTMLElement;
  assessment: JobDiscoveryAssessment;
}

const ACTION_RISK_ORDER: Record<FilterAction, number> = {
  PASS: 0,
  WARN: 1,
  COLLAPSE: 2,
  BLOCK: 3
};

function effectiveAnnualizedMidSalary(a: JobDiscoveryAssessment): number {
  const ps = a.candidate.parsedSalary;
  if (!ps || ps.unit === 'hour') return -1;
  return ((ps.minK + ps.maxK) / 2) * (ps.months / 12);
}

/**
 * 纯函数比较器：根据选定的本地排序方式对已评估岗位排序
 * 铁律：明确诈骗被拦截（BLOCK）的岗位始终置底，绝不因匹配分或高薪排到前列
 */
export function sortJobAssessments<T extends { assessment: JobDiscoveryAssessment }>(
  items: readonly T[],
  mode: SortMode
): T[] {
  const copy = [...items];

  if (mode === 'platform_default') {
    return copy.sort(
      (a, b) => a.assessment.candidate.originalOrder - b.assessment.candidate.originalOrder
    );
  }

  return copy.sort((left, right) => {
    const a = left.assessment;
    const b = right.assessment;

    // 1. BLOCK 风险岗位永远排在非 BLOCK 岗位之后
    const aBlocked = a.riskAction === 'BLOCK' ? 1 : 0;
    const bBlocked = b.riskAction === 'BLOCK' ? 1 : 0;
    if (aBlocked !== bBlocked) return aBlocked - bBlocked;

    if (mode === 'match_first') {
      const aMatch = a.jobMatchScore ?? -1;
      const bMatch = b.jobMatchScore ?? -1;
      if (aMatch !== bMatch) return bMatch - aMatch;
      if (a.jobQualityScore !== b.jobQualityScore) return b.jobQualityScore - a.jobQualityScore;
      if (a.jobRiskScore !== b.jobRiskScore) return a.jobRiskScore - b.jobRiskScore;
    } else if (mode === 'salary_first') {
      const aSalMatch = a.salaryMatchScore ?? -1;
      const bSalMatch = b.salaryMatchScore ?? -1;
      if (aSalMatch !== bSalMatch) return bSalMatch - aSalMatch;
      const aMid = effectiveAnnualizedMidSalary(a);
      const bMid = effectiveAnnualizedMidSalary(b);
      if (aMid !== bMid) return bMid - aMid;
      if (a.jobQualityScore !== b.jobQualityScore) return b.jobQualityScore - a.jobQualityScore;
    } else if (mode === 'quality_first') {
      if (a.jobQualityScore !== b.jobQualityScore) return b.jobQualityScore - a.jobQualityScore;
      const aMatch = a.jobMatchScore ?? -1;
      const bMatch = b.jobMatchScore ?? -1;
      if (aMatch !== bMatch) return bMatch - aMatch;
      if (a.jobRiskScore !== b.jobRiskScore) return a.jobRiskScore - b.jobRiskScore;
    } else if (mode === 'low_risk_first') {
      const aActOrder = ACTION_RISK_ORDER[a.riskAction];
      const bActOrder = ACTION_RISK_ORDER[b.riskAction];
      if (aActOrder !== bActOrder) return aActOrder - bActOrder;
      if (a.jobRiskScore !== b.jobRiskScore) return a.jobRiskScore - b.jobRiskScore;
      const aMatch = a.jobMatchScore ?? -1;
      const bMatch = b.jobMatchScore ?? -1;
      if (aMatch !== bMatch) return bMatch - aMatch;
      if (a.jobQualityScore !== b.jobQualityScore) return b.jobQualityScore - a.jobQualityScore;
    }

    return a.candidate.originalOrder - b.candidate.originalOrder;
  });
}

/**
 * 本地无损排序与优质岗位内联标签控制器：
 * - 仅利用 CSS Flex `order` 改变本地视觉顺序，绝不移动、删除或篡改平台原始 DOM 节点与原始招聘文本
 * - 绝不伪造任何页面不存在的推荐岗位
 */
export class JobRankingController {
  private readonly badgeSignatures = new WeakMap<HTMLElement, string>();
  private readonly styledContainers = new Set<HTMLElement>();

  public applyLocalRankingAndBadges(
    items: readonly RankableDomJob[],
    sortMode: SortMode,
    options?: { renderBadges?: boolean }
  ): RankableDomJob[] {
    if (items.length === 0) return [];

    const doc = items[0].element.ownerDocument ?? document;
    ensurePageStylesInjected(doc);

    const renderBadges = options?.renderBadges ?? true;
    const sorted = sortJobAssessments(items, sortMode);

    if (sortMode === 'platform_default') {
      this.restoreOriginalOrder(items.map((i) => i.element));
    } else {
      const parentGroups = new Map<HTMLElement, RankableDomJob[]>();
      for (const item of sorted) {
        const parent = item.element.parentElement;
        if (!parent) continue;
        const list = parentGroups.get(parent) ?? [];
        list.push(item);
        parentGroups.set(parent, list);
      }

      for (const [parent, groupItems] of parentGroups.entries()) {
        parent.classList.add('jobshield-flex-sortable-list');
        this.styledContainers.add(parent);
        groupItems.forEach((entry, rankIdx) => {
          entry.element.style.order = String(rankIdx);
          entry.element.setAttribute('data-jobshield-rank', String(rankIdx + 1));
        });
      }
    }

    for (const item of sorted) {
      if (!renderBadges || item.assessment.riskAction === 'BLOCK') {
        this.removeDiscoveryBadge(item.element);
        continue;
      }
      this.mountDiscoveryBadgeIdempotent(doc, item.element, item.assessment);
    }

    return sorted;
  }

  public restoreOriginalOrder(elements: readonly HTMLElement[]): void {
    for (const el of elements) {
      el.style.removeProperty('order');
      el.removeAttribute('data-jobshield-rank');
    }
    for (const container of Array.from(this.styledContainers)) {
      container.classList.remove('jobshield-flex-sortable-list');
      this.styledContainers.delete(container);
    }
  }

  public clearAllBadges(elements: readonly HTMLElement[]): void {
    for (const el of elements) {
      this.removeDiscoveryBadge(el);
    }
  }

  private mountDiscoveryBadgeIdempotent(
    doc: Document,
    element: HTMLElement,
    assessment: JobDiscoveryAssessment
  ): void {
    const signature = [
      assessment.jobMatchScore ?? 'null',
      assessment.jobQualityScore,
      assessment.jobRiskScore,
      assessment.riskAction,
      assessment.matchReasons.join('|'),
      assessment.riskWarnings.join('|')
    ].join('::');

    if (
      this.badgeSignatures.get(element) === signature &&
      element.querySelector(`[${DISCOVERY_HOST_ATTR}="true"]`)
    ) {
      return;
    }

    this.removeDiscoveryBadge(element);
    const widget = renderDiscoveryWidget(doc, assessment);
    element.appendChild(widget);
    this.badgeSignatures.set(element, signature);
  }

  private removeDiscoveryBadge(element: HTMLElement): void {
    Array.from(element.children).forEach((child) => {
      if (child.getAttribute(DISCOVERY_HOST_ATTR) === 'true') {
        child.remove();
      }
    });
    this.badgeSignatures.delete(element);
  }
}

export function formatSortModeLabel(mode: SortMode): string {
  switch (mode) {
    case 'platform_default':
      return '平台原始顺序';
    case 'match_first':
      return '匹配度优先';
    case 'salary_first':
      return '薪资匹配优先';
    case 'quality_first':
      return '岗位信息质量优先';
    case 'low_risk_first':
      return '低风险优先';
  }
}
