import type { ContentIdentity, EvaluationResult } from '../../types/risk';
import type { JobDiscoveryAssessment } from '../../types/discovery';
import { SHADOW_WIDGET_CSS } from './styles';

export interface WidgetActionCallbacks {
  onRestore?: () => void;
  onToggleExpand?: (expanded: boolean) => void;
  onWhitelistRecruiter?: () => void;
  onIgnoreRule?: (ruleId: string) => void;
}

export const FILTER_HOST_ATTR = 'data-jobshield-host';
export const DISCOVERY_HOST_ATTR = 'data-jobshield-discovery-host';

function createShadowHost(doc: Document, attrName: string): { host: HTMLElement; shadow: ShadowRoot } {
  const host = doc.createElement('div');
  host.setAttribute(attrName, 'true');
  const shadow = host.attachShadow({ mode: 'open' });
  const style = doc.createElement('style');
  style.textContent = SHADOW_WIDGET_CSS;
  shadow.appendChild(style);
  return { host, shadow };
}

function formatIndependentScores(result: EvaluationResult): string {
  const { fraudScore, harassmentScore, jobAnomalyScore, privacyScore } = result.scores;
  return `独立评分 — 诈骗:${fraudScore} | 骚扰:${harassmentScore} | 岗位异常:${jobAnomalyScore} | 隐私风险:${privacyScore}`;
}

export function renderFilterWidget(
  doc: Document,
  identity: ContentIdentity,
  result: EvaluationResult,
  isExpanded: boolean,
  callbacks: WidgetActionCallbacks
): HTMLElement {
  const { host, shadow } = createShadowHost(doc, FILTER_HOST_ATTR);

  const banner = doc.createElement('div');
  const actionLower = result.action.toLowerCase();
  banner.className = `js-banner js-banner-${actionLower === 'block' ? 'blocked' : actionLower === 'collapse' ? 'collapsed' : 'warn'}`;

  const main = doc.createElement('div');
  main.className = 'js-main';

  const titleRow = doc.createElement('div');
  titleRow.className = 'js-title-row';

  const tag = doc.createElement('span');
  if (result.action === 'BLOCK') {
    tag.className = 'js-tag js-tag-block';
    tag.textContent = 'JobShield 已隐藏高危内容';
  } else if (result.action === 'COLLAPSE') {
    tag.className = 'js-tag js-tag-collapse';
    tag.textContent = 'JobShield 已折叠风险内容';
  } else {
    tag.className = 'js-tag js-tag-warn';
    tag.textContent = 'JobShield 风险核实提醒';
  }
  titleRow.appendChild(tag);

  if (identity.title) {
    const itemTitle = doc.createElement('span');
    itemTitle.textContent =
      result.action === 'WARN' ? '' : `「${identity.title.slice(0, 28)}」`;
    if (itemTitle.textContent) titleRow.appendChild(itemTitle);
  }

  const reasonEl = doc.createElement('div');
  reasonEl.className = 'js-reason';
  reasonEl.textContent =
    result.reasons.length > 0 ? `触发原因：${result.reasons.join('；')}` : result.summary;

  const scoresEl = doc.createElement('div');
  scoresEl.className = 'js-scores';
  scoresEl.textContent = formatIndependentScores(result);

  main.appendChild(titleRow);
  main.appendChild(reasonEl);
  main.appendChild(scoresEl);
  banner.appendChild(main);

  const actions = doc.createElement('div');
  actions.className = 'js-actions';

  if (result.action === 'COLLAPSE') {
    const expandBtn = doc.createElement('button');
    expandBtn.type = 'button';
    expandBtn.className = 'js-btn';
    expandBtn.setAttribute('data-action', 'toggle-expand');
    expandBtn.textContent = isExpanded ? '收起原内容' : '展开查看原内容';
    expandBtn.addEventListener('click', (ev) => {
      ev.stopPropagation();
      callbacks.onToggleExpand?.(!isExpanded);
    });
    actions.appendChild(expandBtn);
  }

  if (result.action === 'BLOCK' || result.action === 'COLLAPSE') {
    const restoreBtn = doc.createElement('button');
    restoreBtn.type = 'button';
    restoreBtn.className = 'js-btn';
    restoreBtn.setAttribute('data-action', 'restore');
    restoreBtn.textContent = '恢复正常显示';
    restoreBtn.addEventListener('click', (ev) => {
      ev.stopPropagation();
      callbacks.onRestore?.();
    });
    actions.appendChild(restoreBtn);
  }

  if (identity.recruiterId && callbacks.onWhitelistRecruiter) {
    const wlBtn = doc.createElement('button');
    wlBtn.type = 'button';
    wlBtn.className = 'js-btn';
    wlBtn.setAttribute('data-action', 'whitelist');
    wlBtn.title = '注意：白名单仅跳过常规过滤，不代表招聘方安全可靠';
    wlBtn.textContent = '招聘者白名单';
    wlBtn.addEventListener('click', (ev) => {
      ev.stopPropagation();
      callbacks.onWhitelistRecruiter?.();
    });
    actions.appendChild(wlBtn);
  }

  const primaryRule = result.evidences[0];
  if (primaryRule && callbacks.onIgnoreRule) {
    const ignoreBtn = doc.createElement('button');
    ignoreBtn.type = 'button';
    ignoreBtn.className = 'js-btn';
    ignoreBtn.setAttribute('data-action', 'ignore-rule');
    ignoreBtn.textContent = '忽略此规则';
    ignoreBtn.addEventListener('click', (ev) => {
      ev.stopPropagation();
      callbacks.onIgnoreRule?.(primaryRule.ruleId);
    });
    actions.appendChild(ignoreBtn);
  }

  banner.appendChild(actions);
  shadow.appendChild(banner);
  return host;
}

/**
 * 渲染三分离（匹配度 / 信息完整度质量 / 风险提示）的优质岗位发现内联标签
 * 绝不展示单一混合总分
 */
export function renderDiscoveryWidget(
  doc: Document,
  assessment: JobDiscoveryAssessment
): HTMLElement {
  const { host, shadow } = createShadowHost(doc, DISCOVERY_HOST_ATTR);

  const bar = doc.createElement('div');
  const hasRisk = assessment.jobRiskScore > 0 || assessment.riskAction !== 'PASS';
  bar.className = `js-discovery-bar${hasRisk ? ' has-risk' : ''}`;

  const pills = doc.createElement('div');
  pills.className = 'js-pills';

  const matchPill = doc.createElement('span');
  matchPill.className = 'js-pill js-pill-match';
  matchPill.textContent =
    assessment.jobMatchScore !== null
      ? `岗位匹配度 ${assessment.jobMatchScore}分`
      : '岗位匹配度：未设置偏好';
  pills.appendChild(matchPill);

  const qualityPill = doc.createElement('span');
  qualityPill.className = 'js-pill js-pill-quality';
  qualityPill.textContent = `信息完整质量 ${assessment.jobQualityScore}分`;
  pills.appendChild(qualityPill);

  const riskPill = doc.createElement('span');
  riskPill.className = `js-pill ${hasRisk ? 'js-pill-risk-alert' : 'js-pill-risk-safe'}`;
  riskPill.textContent = hasRisk
    ? `风险指数 ${assessment.jobRiskScore}（匹配高不等于安全）`
    : '风险检查：未见明显异常';
  pills.appendChild(riskPill);

  bar.appendChild(pills);

  if (assessment.matchReasons.length > 0 || assessment.recommendationReasons.length > 0) {
    const reasonLine = doc.createElement('div');
    reasonLine.className = 'js-meta-line';
    const combined = [...assessment.recommendationReasons, ...assessment.matchReasons].slice(0, 3);
    reasonLine.textContent = `推荐与匹配依据：${combined.join(' · ')}`;
    bar.appendChild(reasonLine);
  }

  if (assessment.riskWarnings.length > 0) {
    const warnLine = doc.createElement('div');
    warnLine.className = 'js-meta-line';
    warnLine.style.color = '#b45309';
    warnLine.textContent = `风险提示：${assessment.riskWarnings.join('；')}`;
    bar.appendChild(warnLine);
  }

  shadow.appendChild(bar);
  return host;
}
