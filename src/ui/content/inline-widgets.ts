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

export interface DiscoveryWidgetOptions {
  defaultExpanded?: boolean;
  onExpandChange?: (expanded: boolean) => void;
}

function buildInlineBriefReason(assessment: JobDiscoveryAssessment): string {
  if (assessment.excludedHit) {
    return `不符：命中${assessment.excludedHit}`;
  }
  if (!assessment.hasConfiguredPreferences || assessment.jobMatchScore === null) {
    if (assessment.qualityAssessment.strengths.length > 0) {
      return assessment.qualityAssessment.strengths[0];
    }
    return `已披露 ${assessment.qualityAssessment.presentFields.length} 项岗位信息`;
  }
  if (assessment.jobMatchScore >= 60 && assessment.matchReasons.length > 0) {
    return assessment.matchReasons.slice(0, 2).join(' · ');
  }
  if (assessment.mismatchReasons.length > 0) {
    return `不符：${assessment.mismatchReasons.slice(0, 2).join(' · ')}`;
  }
  if (assessment.matchReasons.length > 0) {
    return assessment.matchReasons.slice(0, 2).join(' · ');
  }
  return `信息完整度 ${assessment.jobQualityScore}%`;
}

/**
 * 渲染轻量化单行岗位发现标签 + 用户主动展开的三分离详细评分（JobShield 2.0）：
 * - 默认仅占用单行紧凑高度，不遮挡 BOSS 原生标题、薪资与“立即沟通”按钮
 * - 同时解释匹配原因与不符合条件的原因
 * - 风险标识与匹配度严格分离；点击“详情”按钮按需展开完整三维明细
 */
export function renderDiscoveryWidget(
  doc: Document,
  assessment: JobDiscoveryAssessment,
  options?: DiscoveryWidgetOptions
): HTMLElement {
  const { host, shadow } = createShadowHost(doc, DISCOVERY_HOST_ATTR);
  let expanded = options?.defaultExpanded ?? false;

  const hasRisk = assessment.jobRiskScore > 0 || assessment.riskAction !== 'PASS';
  const isHighMatchSafe =
    !hasRisk &&
    !assessment.excludedHit &&
    assessment.jobMatchScore !== null &&
    assessment.jobMatchScore >= 78;

  const wrap = doc.createElement('div');
  wrap.className = 'js-discovery-wrap';

  const strip = doc.createElement('div');
  strip.className = `js-discovery-strip${hasRisk ? ' has-risk' : isHighMatchSafe ? ' is-high-match' : ''}`;
  strip.setAttribute('data-testid', 'inline-discovery-strip');

  // 1. 小型匹配度或信息完整度主标签
  const primaryPill = doc.createElement('span');
  primaryPill.setAttribute('data-testid', 'inline-match-pill');
  if (assessment.jobMatchScore !== null) {
    if (assessment.excludedHit) {
      primaryPill.className = 'js-pill js-pill-match-low';
      primaryPill.textContent = `已排除 · ${assessment.jobMatchScore}%`;
    } else if (assessment.jobMatchScore >= 78) {
      primaryPill.className = 'js-pill js-pill-match-high';
      primaryPill.textContent = `★ 高匹配 ${assessment.jobMatchScore}%`;
    } else if (assessment.jobMatchScore >= 60) {
      primaryPill.className = 'js-pill js-pill-match-mid';
      primaryPill.textContent = `匹配 ${assessment.jobMatchScore}%`;
    } else {
      primaryPill.className = 'js-pill js-pill-match-low';
      primaryPill.textContent = `匹配偏低 ${assessment.jobMatchScore}%`;
    }
  } else {
    primaryPill.className = 'js-pill js-pill-quality';
    primaryPill.textContent = `信息完整度 ${assessment.jobQualityScore}%`;
  }
  strip.appendChild(primaryPill);

  // 2. 独立风险标识（仅当检出风险信号时醒目呈现，绝不与匹配分混算）
  if (hasRisk) {
    const riskChip = doc.createElement('span');
    riskChip.className = 'js-pill js-pill-risk-alert';
    riskChip.setAttribute('data-testid', 'inline-risk-pill');
    riskChip.textContent = `⚠️ 风险 ${assessment.jobRiskScore}`;
    strip.appendChild(riskChip);
  }

  // 3. 单行简短匹配/不符原因
  const briefReason = doc.createElement('span');
  briefReason.className = 'js-inline-reason';
  briefReason.setAttribute('data-testid', 'inline-brief-reason');
  briefReason.textContent = buildInlineBriefReason(assessment);
  strip.appendChild(briefReason);

  // 4. 用户按需展开详细评分按钮（拦截冒泡避免误触发 BOSS 岗位卡片跳转）
  const detailPanel = doc.createElement('div');
  detailPanel.className = 'js-discovery-detail';
  detailPanel.setAttribute('data-testid', 'inline-discovery-detail');
  detailPanel.hidden = !expanded;

  const toggleBtn = doc.createElement('button');
  toggleBtn.type = 'button';
  toggleBtn.className = 'js-detail-toggle';
  toggleBtn.setAttribute('data-action', 'toggle-discovery-detail');
  toggleBtn.setAttribute('aria-expanded', String(expanded));
  toggleBtn.textContent = expanded ? '收起 ▴' : '详情 ▾';
  toggleBtn.addEventListener('click', (ev) => {
    ev.preventDefault();
    ev.stopPropagation();
    expanded = !expanded;
    detailPanel.hidden = !expanded;
    toggleBtn.setAttribute('aria-expanded', String(expanded));
    toggleBtn.textContent = expanded ? '收起 ▴' : '详情 ▾';
    options?.onExpandChange?.(expanded);
  });
  strip.appendChild(toggleBtn);

  // 5. 按需展开的三分离详细评分面板
  detailPanel.addEventListener('click', (ev) => {
    ev.stopPropagation();
  });

  const trioPills = doc.createElement('div');
  trioPills.className = 'js-pills';

  const detailMatchPill = doc.createElement('span');
  detailMatchPill.className = 'js-pill js-pill-match-high';
  detailMatchPill.textContent =
    assessment.jobMatchScore !== null
      ? `岗位匹配度 ${assessment.jobMatchScore}分`
      : '岗位匹配度：未配置求职偏好';
  trioPills.appendChild(detailMatchPill);

  const detailQualityPill = doc.createElement('span');
  detailQualityPill.className = 'js-pill js-pill-quality';
  detailQualityPill.textContent = `信息完整质量 ${assessment.jobQualityScore}分`;
  trioPills.appendChild(detailQualityPill);

  const detailRiskPill = doc.createElement('span');
  detailRiskPill.className = `js-pill ${hasRisk ? 'js-pill-risk-alert' : 'js-pill-risk-safe'}`;
  detailRiskPill.textContent = hasRisk
    ? `独立风险指数 ${assessment.jobRiskScore}（匹配高不等于安全）`
    : '风险检查：未见明显异常';
  trioPills.appendChild(detailRiskPill);
  detailPanel.appendChild(trioPills);

  if (assessment.candidate.parsedSalary && assessment.candidate.parsedSalary.months > 12) {
    const bonusLine = doc.createElement('div');
    bonusLine.className = 'js-meta-line';
    bonusLine.textContent = `薪资结构说明：基础月薪 ${assessment.candidate.parsedSalary.minK}-${assessment.candidate.parsedSalary.maxK}K/月，另含 ${assessment.candidate.parsedSalary.months}薪 年终结构（未折算进基础月薪）`;
    detailPanel.appendChild(bonusLine);
  }

  if (assessment.matchReasons.length > 0) {
    const matchLine = doc.createElement('div');
    matchLine.className = 'js-meta-line';
    matchLine.textContent = `匹配依据：${assessment.matchReasons.join('；')}`;
    detailPanel.appendChild(matchLine);
  }

  if (assessment.mismatchReasons.length > 0) {
    const mismatchLine = doc.createElement('div');
    mismatchLine.className = 'js-meta-line';
    mismatchLine.textContent = `不符或待确认项：${assessment.mismatchReasons.join('；')}`;
    detailPanel.appendChild(mismatchLine);
  }

  if (assessment.candidate.missingFields.length > 0) {
    const missingLine = doc.createElement('div');
    missingLine.className = 'js-meta-line';
    missingLine.textContent = `页面未提供字段：${assessment.candidate.missingFields.join('、')}`;
    detailPanel.appendChild(missingLine);
  }

  if (assessment.riskWarnings.length > 0) {
    const warnLine = doc.createElement('div');
    warnLine.className = 'js-meta-line';
    warnLine.style.color = '#b45309';
    warnLine.textContent = `⚠️ 风险提示：${assessment.riskWarnings.join('；')}`;
    detailPanel.appendChild(warnLine);
  }

  wrap.appendChild(strip);
  wrap.appendChild(detailPanel);
  shadow.appendChild(wrap);
  return host;
}
