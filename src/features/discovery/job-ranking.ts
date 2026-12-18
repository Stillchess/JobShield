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

const NON_CARD_STRUCTURAL_TAGS = new Set(['HEADER', 'NAV', 'ASIDE', 'FOOTER']);

function baseMonthlyMidSalary(a: JobDiscoveryAssessment): number {
  const ps = a.candidate.parsedSalary;
  if (!ps || ps.unit === 'hour') return -1;
  return (ps.minK + ps.maxK) / 2;
}

/**
 * 判断父容器是否可以安全使用纵向 Flex `order` 排序：
 * - 若父容器属于多列 CSS Grid（例如城市首页三列精选卡片网格），或混有导航/侧栏等非岗位结构块，
 *   禁止强行覆盖为单列 Flex，自动安全降级为仅轻量高亮匹配岗位！
 */
export function isContainerSafeForFlexOrder(
  parent: HTMLElement,
  groupItems: readonly RankableDomJob[]
): boolean {
  if (groupItems.length < 2) return false;
  const tag = parent.tagName;
  if (tag === 'BODY' || tag === 'HTML' || tag === 'MAIN') return false;

  if (parent.getAttribute('data-jobshield-unsortable') === 'true') {
    return false;
  }

  // 检查直接子元素是否混杂页面头部/侧栏等非列表结构块，或非岗位子节点占比过高
  const children = Array.from(parent.children).filter(
    (ch) =>
      ch.getAttribute('data-jobshield-host') !== 'true' &&
      ch.getAttribute('data-jobshield-discovery-host') !== 'true'
  );
  if (children.some((ch) => NON_CARD_STRUCTURAL_TAGS.has(ch.tagName))) {
    return false;
  }

  const cardSet = new Set<Element>(groupItems.map((g) => g.element));
  const nonCardCount = children.filter((ch) => !cardSet.has(ch)).length;
  if (nonCardCount > Math.max(3, groupItems.length)) {
    return false;
  }

  // 检查宿主原始计算样式是否为多列 Grid 或横向多列换行 Flex（尚未添加插件排序类前）
  if (!parent.classList.contains('jobshield-flex-sortable-list')) {
    const win = parent.ownerDocument?.defaultView;
    if (win && typeof win.getComputedStyle === 'function') {
      const style = win.getComputedStyle(parent);
      const display = style.display || '';
      if (display === 'grid' || display === 'inline-grid') {
        const cols = (style.gridTemplateColumns || '').trim();
        if (cols && cols !== 'none' && cols.split(/\s+/).length > 1) {
          return false;
        }
      }
      if (
        (display === 'flex' || display === 'inline-flex') &&
        (style.flexDirection === 'row' || style.flexDirection === 'row-reverse') &&
        style.flexWrap === 'wrap'
      ) {
        return false;
      }
    }
  }

  return true;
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
      const aMid = baseMonthlyMidSalary(a);
      const bMid = baseMonthlyMidSalary(b);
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
 * 本地无损排序与轻量化优质岗位标记控制器（JobShield 2.0）：
 * - 仅在安全纵向列表容器上使用 CSS `order` 调整视觉顺序；遇到多列网格或复杂容器自动降级为轻量高亮
 * - 幂等更新，不重复修改已排序节点属性，绝不物理移动、删除或伪造平台岗位节点
 */
export class JobRankingController {
  private readonly badgeSignatures = new WeakMap<HTMLElement, string>();
  private readonly expandedCards = new WeakSet<HTMLElement>();
  private readonly styledContainers = new Set<HTMLElement>();
  private readonly styledNonCardSiblings = new Set<HTMLElement>();
  private lastSortDegraded = false;

  public didDegradeToHighlightOnly(): boolean {
    return this.lastSortDegraded;
  }

  public applyLocalRankingAndBadges(
    items: readonly RankableDomJob[],
    sortMode: SortMode,
    options?: { renderBadges?: boolean }
  ): RankableDomJob[] {
    if (items.length === 0) {
      this.lastSortDegraded = false;
      return [];
    }

    const doc = items[0].element.ownerDocument ?? document;
    ensurePageStylesInjected(doc);

    const renderBadges = options?.renderBadges ?? true;
    const sorted = sortJobAssessments(items, sortMode);
    this.lastSortDegraded = false;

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

      const activeParents = new Set<HTMLElement>();
      for (const [parent, groupItems] of parentGroups.entries()) {
        if (!isContainerSafeForFlexOrder(parent, groupItems)) {
          // 容器结构不适合纵向 Flex 重排 -> 安全降级为轻量高亮，绝不破坏平台页面排版
          this.lastSortDegraded = true;
          parent.classList.remove('jobshield-flex-sortable-list');
          this.styledContainers.delete(parent);
          for (const entry of groupItems) {
            entry.element.style.removeProperty('order');
            entry.element.removeAttribute('data-jobshield-rank');
          }
          continue;
        }

        activeParents.add(parent);
        if (!parent.classList.contains('jobshield-flex-sortable-list')) {
          parent.classList.add('jobshield-flex-sortable-list');
        }
        this.styledContainers.add(parent);

        const groupElementSet = new Set<HTMLElement>(groupItems.map((g) => g.element));
        let seenFirstCard = false;
        for (const child of Array.from(parent.children)) {
          if (!(child instanceof HTMLElement)) continue;
          if (groupElementSet.has(child)) {
            seenFirstCard = true;
            continue;
          }
          // 保持列表内前置提示节点置顶 (-1)，尾部“加载更多/分页”哨兵节点置底 (N + 10)，防止默认 order:0 窜入卡片中间
          const siblingOrder = seenFirstCard ? String(groupItems.length + 10) : '-1';
          if (child.style.order !== siblingOrder) {
            child.style.order = siblingOrder;
          }
          this.styledNonCardSiblings.add(child);
        }

        groupItems.forEach((entry, rankIdx) => {
          const nextOrder = String(rankIdx);
          const nextRank = String(rankIdx + 1);
          if (entry.element.style.order !== nextOrder) {
            entry.element.style.order = nextOrder;
          }
          if (entry.element.getAttribute('data-jobshield-rank') !== nextRank) {
            entry.element.setAttribute('data-jobshield-rank', nextRank);
          }
        });
      }

      // 清理已不再活跃的历史容器类
      for (const oldParent of Array.from(this.styledContainers)) {
        if (!activeParents.has(oldParent)) {
          oldParent.classList.remove('jobshield-flex-sortable-list');
          this.styledContainers.delete(oldParent);
        }
      }
    }

    for (const item of sorted) {
      if (!renderBadges || item.assessment.riskAction === 'BLOCK') {
        this.removeDiscoveryBadge(item.element);
        continue;
      }
      this.applyHighMatchAccent(item.element, item.assessment);
      this.mountDiscoveryBadgeIdempotent(doc, item.element, item.assessment);
    }

    return sorted;
  }

  public restoreOriginalOrder(elements: readonly HTMLElement[]): void {
    for (const el of elements) {
      el.style.removeProperty('order');
      el.removeAttribute('data-jobshield-rank');
    }
    for (const sib of Array.from(this.styledNonCardSiblings)) {
      sib.style.removeProperty('order');
      this.styledNonCardSiblings.delete(sib);
    }
    for (const container of Array.from(this.styledContainers)) {
      container.classList.remove('jobshield-flex-sortable-list');
      this.styledContainers.delete(container);
    }
    this.lastSortDegraded = false;
  }

  public clearAllBadges(elements: readonly HTMLElement[]): void {
    for (const el of elements) {
      this.removeDiscoveryBadge(el);
    }
  }

  private applyHighMatchAccent(
    element: HTMLElement,
    assessment: JobDiscoveryAssessment
  ): void {
    const shouldHighlight =
      assessment.riskAction === 'PASS' &&
      assessment.jobRiskScore === 0 &&
      !assessment.excludedHit &&
      assessment.jobMatchScore !== null &&
      assessment.jobMatchScore >= 78;

    if (shouldHighlight) {
      if (element.getAttribute('data-jobshield-highlight') !== 'high-match') {
        element.setAttribute('data-jobshield-highlight', 'high-match');
      }
    } else if (element.hasAttribute('data-jobshield-highlight')) {
      element.removeAttribute('data-jobshield-highlight');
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
      assessment.excludedHit ?? '',
      assessment.matchReasons.join('|'),
      assessment.mismatchReasons.join('|'),
      assessment.riskWarnings.join('|')
    ].join('::');

    if (
      this.badgeSignatures.get(element) === signature &&
      element.querySelector(`[${DISCOVERY_HOST_ATTR}="true"]`)
    ) {
      return;
    }

    const wasExpanded = this.expandedCards.has(element);
    this.removeInjectedBadgeHostOnly(element);
    const widget = renderDiscoveryWidget(doc, assessment, {
      defaultExpanded: wasExpanded,
      onExpandChange: (isOpen) => {
        if (isOpen) this.expandedCards.add(element);
        else this.expandedCards.delete(element);
      }
    });
    element.appendChild(widget);
    this.badgeSignatures.set(element, signature);
  }

  private removeInjectedBadgeHostOnly(element: HTMLElement): void {
    Array.from(element.children).forEach((child) => {
      if (child.getAttribute(DISCOVERY_HOST_ATTR) === 'true') {
        child.remove();
      }
    });
  }

  private removeDiscoveryBadge(element: HTMLElement): void {
    this.removeInjectedBadgeHostOnly(element);
    element.removeAttribute('data-jobshield-highlight');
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
