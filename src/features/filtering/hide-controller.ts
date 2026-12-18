import type {
  ContentIdentity,
  EvaluationResult,
  FilterAction
} from '../../types/risk';
import { ensurePageStylesInjected } from '../../ui/content/styles';
import {
  FILTER_HOST_ATTR,
  renderFilterWidget
} from '../../ui/content/inline-widgets';

export interface AppliedVisualEntry {
  element: HTMLElement;
  identity: ContentIdentity;
  result: EvaluationResult;
  fingerprint: string;
  expanded: boolean;
}

export interface HideControllerHooks {
  onManualRestore?: (identity: ContentIdentity, element: HTMLElement) => void;
  onWhitelistRecruiter?: (identity: ContentIdentity, element: HTMLElement) => void;
  onIgnoreRule?: (ruleId: string, identity: ContentIdentity, element: HTMLElement) => void;
  onHiddenApplied?: (identity: ContentIdentity, result: EvaluationResult, element: HTMLElement) => void;
}

export class HideController {
  private readonly elementStates = new WeakMap<HTMLElement, AppliedVisualEntry>();
  private readonly trackedElements = new Set<HTMLElement>();
  private hooks: HideControllerHooks;

  constructor(hooks: HideControllerHooks = {}) {
    this.hooks = hooks;
  }

  public setHooks(hooks: HideControllerHooks): void {
    this.hooks = { ...this.hooks, ...hooks };
  }

  /**
   * 对目标 DOM 元素应用可恢复的视觉拦截状态（BLOCK / COLLAPSE / WARN / PASS）
   * 具备幂等性：页面重复触发更新且内容/结论未变化时，绝不重复注入或重复触发隐藏记录
   */
  public applyDecision(
    element: HTMLElement,
    identity: ContentIdentity,
    result: EvaluationResult,
    contentFingerprint: string
  ): { changed: boolean; appliedAction: FilterAction } {
    const doc = element.ownerDocument ?? document;
    ensurePageStylesInjected(doc);

    const existing = this.elementStates.get(element);
    if (
      existing &&
      existing.fingerprint === contentFingerprint &&
      existing.result.action === result.action &&
      existing.result.summary === result.summary
    ) {
      return { changed: false, appliedAction: result.action };
    }

    // 若结果变为 PASS，彻底清理已挂载的视觉样式与提示条，100% 恢复原始 DOM
    if (result.action === 'PASS') {
      const hadVisual = this.clearVisualState(element);
      return { changed: hadVisual, appliedAction: 'PASS' };
    }

    // 先清理旧的插件提示宿主节点（绝不触碰平台原始子节点）
    this.removeInjectedFilterHosts(element);

    const visualAttr =
      result.action === 'BLOCK'
        ? 'blocked'
        : result.action === 'COLLAPSE'
          ? 'collapsed'
          : 'warn';

    element.setAttribute('data-jobshield-visual', visualAttr);
    element.setAttribute('data-jobshield-action', result.action);
    if (identity.id) {
      element.setAttribute('data-jobshield-id', identity.id);
    } else if (identity.sessionKey) {
      element.setAttribute('data-jobshield-session-key', identity.sessionKey);
    }
    element.removeAttribute('data-jobshield-expanded');

    const entry: AppliedVisualEntry = {
      element,
      identity,
      result,
      fingerprint: contentFingerprint,
      expanded: false
    };

    const widgetHost = this.buildWidget(doc, entry);
    element.insertBefore(widgetHost, element.firstChild);

    this.elementStates.set(element, entry);
    this.trackedElements.add(element);

    if (result.action === 'BLOCK' || result.action === 'COLLAPSE') {
      this.hooks.onHiddenApplied?.(identity, result, element);
    }

    return { changed: true, appliedAction: result.action };
  }

  /**
   * 切换 COLLAPSE 折叠项的临时展开/收起状态（保留风险横幅，同时展示原始节点）
   */
  public setCollapsedExpanded(element: HTMLElement, expanded: boolean): boolean {
    const entry = this.elementStates.get(element);
    if (!entry || entry.result.action !== 'COLLAPSE') return false;

    entry.expanded = expanded;
    if (expanded) {
      element.setAttribute('data-jobshield-expanded', 'true');
    } else {
      element.removeAttribute('data-jobshield-expanded');
    }

    const doc = element.ownerDocument ?? document;
    this.removeInjectedFilterHosts(element);
    const widgetHost = this.buildWidget(doc, entry);
    element.insertBefore(widgetHost, element.firstChild);
    return true;
  }

  /**
   * 撤销单个元素的隐藏/折叠/警告状态，原始 DOM 子节点 100% 保持原样恢复可见
   */
  public clearVisualState(element: HTMLElement): boolean {
    const hadAttr = element.hasAttribute('data-jobshield-visual');
    this.removeInjectedFilterHosts(element);
    element.removeAttribute('data-jobshield-visual');
    element.removeAttribute('data-jobshield-action');
    element.removeAttribute('data-jobshield-expanded');
    this.elementStates.delete(element);
    this.trackedElements.delete(element);
    return hadAttr;
  }

  /**
   * 按稳定 contentId 查找并恢复当前页面上所有匹配的 DOM 节点
   */
  public restoreByContentId(contentId: string): number {
    let restoredCount = 0;
    for (const el of Array.from(this.trackedElements)) {
      const state = this.elementStates.get(el);
      if (state?.identity.id === contentId || el.getAttribute('data-jobshield-id') === contentId) {
        if (this.clearVisualState(el)) {
          restoredCount++;
        }
      }
    }
    return restoredCount;
  }

  /**
   * 按招聘者 ID 恢复当前页面关联的所有已隐藏/折叠节点
   */
  public restoreByRecruiterId(recruiterId: string): number {
    let restoredCount = 0;
    for (const el of Array.from(this.trackedElements)) {
      const state = this.elementStates.get(el);
      if (state?.identity.recruiterId === recruiterId) {
        if (this.clearVisualState(el)) {
          restoredCount++;
        }
      }
    }
    return restoredCount;
  }

  /**
   * 一键清理页面所有已应用的拦截视觉控制（例如用户暂停插件或卸载状态时）
   */
  public clearAll(): number {
    let count = 0;
    for (const el of Array.from(this.trackedElements)) {
      if (this.clearVisualState(el)) {
        count++;
      }
    }
    return count;
  }

  public getTrackedStates(): AppliedVisualEntry[] {
    const active: AppliedVisualEntry[] = [];
    for (const el of Array.from(this.trackedElements)) {
      if (!el.isConnected) {
        this.trackedElements.delete(el);
        continue;
      }
      const entry = this.elementStates.get(el);
      if (entry) active.push(entry);
    }
    return active;
  }

  private removeInjectedFilterHosts(element: HTMLElement): void {
    Array.from(element.children).forEach((child) => {
      if (child.getAttribute(FILTER_HOST_ATTR) === 'true') {
        child.remove();
      }
    });
  }

  private buildWidget(doc: Document, entry: AppliedVisualEntry): HTMLElement {
    return renderFilterWidget(doc, entry.identity, entry.result, entry.expanded, {
      onRestore: () => {
        this.clearVisualState(entry.element);
        this.hooks.onManualRestore?.(entry.identity, entry.element);
      },
      onToggleExpand: (nextExpanded) => {
        this.setCollapsedExpanded(entry.element, nextExpanded);
      },
      onWhitelistRecruiter: entry.identity.recruiterId
        ? () => {
            this.clearVisualState(entry.element);
            this.hooks.onWhitelistRecruiter?.(entry.identity, entry.element);
          }
        : undefined,
      onIgnoreRule: (ruleId) => {
        this.hooks.onIgnoreRule?.(ruleId, entry.identity, entry.element);
      }
    });
  }
}
