import type {
  JobDiscoveryAssessment,
  SortMode,
  WorkType
} from '../../types/discovery';
import { LocalStore } from '../../core/storage/local-store';
import {
  formatSortModeLabel,
  sortJobAssessments
} from '../../features/discovery/job-ranking';
import {
  formatWorkTypeLabel,
  sanitizeUserPreferences
} from '../../features/discovery/preference-model';

function escapeHtml(raw: string): string {
  return raw
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function splitCommaInput(val: string): string[] {
  return val
    .split(/[,，、\n]+/)
    .map((s) => s.trim())
    .filter(Boolean);
}

const SORT_MODES: SortMode[] = [
  'platform_default',
  'match_first',
  'salary_first',
  'quality_first',
  'low_risk_first'
];

const WORK_TYPES: WorkType[] = ['full_time', 'part_time', 'internship', 'remote'];

/**
 * UI 功能区 3：优质岗位发现与本地排序面板
 * - 明确区分岗位匹配度、信息完整度质量与风险评估（绝不仅展示单一总分）
 * - 支持全部 8 项偏好与自定义权重设置（未填项绝不擅自假设）
 * - 严格说明仅分析当前页面已加载的真实岗位，未加载或无权限数据明确提示无法获取
 */
export function renderJobDiscoveryTab(
  container: HTMLElement,
  store: LocalStore,
  loadedAssessments: readonly JobDiscoveryAssessment[],
  options?: { isBossPageConnected?: boolean }
): void {
  const doc = container.ownerDocument ?? document;
  const prefs = store.getUserPreferences();
  const { sortMode } = store.getDiscoveryState();
  const isBossConnected = options?.isBossPageConnected ?? true;

  container.innerHTML = '';

  // 1. 三分离安全说明与数据访问边界卡片
  const noticeCard = doc.createElement('section');
  noticeCard.className = 'js-card';
  noticeCard.innerHTML = `
    <div class="js-section-title">优质岗位发现与本地排序</div>
    <div class="js-safety-banner" data-testid="discovery-separation-notice">
      📌 核心说明：<strong>岗位匹配度</strong>、<strong>信息完整质量</strong>与<strong>风险评估</strong>三项指标严格独立计算。匹配度高绝不代表招聘安全，信息完整度高也不等同于企业可靠背书；命中诈骗风险的岗位仍会被优先提示或拦截。
    </div>
    <div class="js-hint" style="margin-top:6px;" data-testid="discovery-data-boundary-notice">
      🔒 数据边界：仅对当前页面已正常加载的真实可见岗位进行本地评分与视觉重排，不调用未授权接口、不自动爬取翻页、绝不伪造推荐岗位。
    </div>
  `;
  container.appendChild(noticeCard);

  // 2. 本地排序切换区
  const sortCard = doc.createElement('section');
  sortCard.className = 'js-card';
  sortCard.innerHTML = `
    <div class="js-section-title">本地展示排序方式（不修改平台原始招聘数据）</div>
  `;

  const sortBtnGroup = doc.createElement('div');
  sortBtnGroup.className = 'js-inline-actions';
  sortBtnGroup.style.marginTop = '8px';

  for (const mode of SORT_MODES) {
    const btn = doc.createElement('button');
    btn.type = 'button';
    btn.className = mode === sortMode ? 'js-primary-btn' : 'js-secondary-btn';
    btn.setAttribute('data-testid', `sort-mode-${mode}`);
    btn.textContent = formatSortModeLabel(mode);
    btn.addEventListener('click', () => {
      void store.updateDiscoveryState({ sortMode: mode });
    });
    sortBtnGroup.appendChild(btn);
  }
  sortCard.appendChild(sortBtnGroup);
  container.appendChild(sortCard);

  // 3. 用户求职偏好与动态权重表单
  const prefCard = doc.createElement('section');
  prefCard.className = 'js-card';
  prefCard.innerHTML = `
    <div class="js-section-title">岗位匹配偏好配置（未填写的维度不会擅自假设默认值）</div>
  `;

  const form = doc.createElement('form');
  form.className = 'js-pref-form';
  form.setAttribute('data-testid', 'preference-form');
  form.innerHTML = `
    <div class="js-form-grid">
      <label class="js-field">
        <span>期望月薪下限（K/月，可留空）</span>
        <input type="number" min="0" step="1" name="expectedSalaryMin" data-testid="pref-salary-min"
          value="${prefs.expectedSalaryMin !== null ? prefs.expectedSalaryMin : ''}" placeholder="未填写不假设" />
      </label>
      <label class="js-field">
        <span>期望月薪上限（K/月，可留空）</span>
        <input type="number" min="0" step="1" name="expectedSalaryMax" data-testid="pref-salary-max"
          value="${prefs.expectedSalaryMax !== null ? prefs.expectedSalaryMax : ''}" placeholder="未填写不假设" />
      </label>
      <label class="js-field">
        <span>期望城市（逗号分隔）</span>
        <input type="text" name="expectedCities" data-testid="pref-cities"
          value="${escapeHtml(prefs.expectedCities.join('，'))}" placeholder="如：杭州，上海" />
      </label>
      <label class="js-field">
        <span>目标岗位（逗号分隔）</span>
        <input type="text" name="targetRoles" data-testid="pref-roles"
          value="${escapeHtml(prefs.targetRoles.join('，'))}" placeholder="如：前端开发，全栈工程师" />
      </label>
      <label class="js-field">
        <span>经验要求</span>
        <select name="experienceRequirement" data-testid="pref-experience">
          <option value="" ${prefs.experienceRequirement === null ? 'selected' : ''}>未设置（不作假设）</option>
          <option value="在校/应届" ${prefs.experienceRequirement === '在校/应届' ? 'selected' : ''}>在校/应届</option>
          <option value="1-3年" ${prefs.experienceRequirement === '1-3年' ? 'selected' : ''}>1-3年</option>
          <option value="3-5年" ${prefs.experienceRequirement === '3-5年' ? 'selected' : ''}>3-5年</option>
          <option value="5-10年" ${prefs.experienceRequirement === '5-10年' ? 'selected' : ''}>5-10年</option>
          <option value="经验不限" ${prefs.experienceRequirement === '经验不限' ? 'selected' : ''}>经验不限</option>
        </select>
      </label>
      <label class="js-field">
        <span>关注关键词/技能（逗号分隔）</span>
        <input type="text" name="focusKeywords" data-testid="pref-focus-keywords"
          value="${escapeHtml(prefs.focusKeywords.join('，'))}" placeholder="如：TypeScript，React，双休" />
      </label>
      <label class="js-field">
        <span>排除行业（逗号分隔）</span>
        <input type="text" name="excludedIndustries" data-testid="pref-excluded-industries"
          value="${escapeHtml(prefs.excludedIndustries.join('，'))}" placeholder="如：外包，催收" />
      </label>
      <label class="js-field">
        <span>排除关键词（逗号分隔）</span>
        <input type="text" name="excludedKeywords" data-testid="pref-excluded-keywords"
          value="${escapeHtml(prefs.excludedKeywords.join('，'))}" placeholder="如：驻场，大小周，电销" />
      </label>
    </div>
    <div class="js-worktype-row">
      <span class="js-item-title">期望工作性质：</span>
      ${WORK_TYPES.map(
        (wt) => `
        <label class="js-inline-check">
          <input type="checkbox" name="workType_${wt}" value="${wt}" ${
            prefs.workTypes.includes(wt) ? 'checked' : ''
          } />
          <span>${formatWorkTypeLabel(wt)}</span>
        </label>
      `
      ).join('')}
    </div>
    <div class="js-form-grid" style="margin-top:8px;">
      <label class="js-field">
        <span>薪资维度权重 (0~3)</span>
        <input type="number" min="0" max="3" step="0.1" name="weight_salary" value="${prefs.weights.salary}" />
      </label>
      <label class="js-field">
        <span>地区维度权重 (0~3)</span>
        <input type="number" min="0" max="3" step="0.1" name="weight_location" value="${prefs.weights.location}" />
      </label>
      <label class="js-field">
        <span>岗位名称权重 (0~3)</span>
        <input type="number" min="0" max="3" step="0.1" name="weight_roleTitle" value="${prefs.weights.roleTitle}" />
      </label>
      <label class="js-field">
        <span>技能与关注词权重 (0~3)</span>
        <input type="number" min="0" max="3" step="0.1" name="weight_skills" value="${prefs.weights.skills}" />
      </label>
    </div>
    <div class="js-inline-actions" style="margin-top:10px;">
      <button type="submit" class="js-primary-btn" data-testid="save-preferences-btn">保存求职偏好并立即重算</button>
      <button type="button" class="js-secondary-btn" data-testid="reset-preferences-btn">清空所有偏好</button>
    </div>
  `;

  form.addEventListener('submit', (ev) => {
    ev.preventDefault();
    const fd = new FormData(form);
    const rawMin = String(fd.get('expectedSalaryMin') ?? '').trim();
    const rawMax = String(fd.get('expectedSalaryMax') ?? '').trim();
    const selectedWorkTypes = WORK_TYPES.filter((wt) => fd.get(`workType_${wt}`) !== null);
    const expReqRaw = String(fd.get('experienceRequirement') ?? '').trim();

    const sanitized = sanitizeUserPreferences({
      expectedSalaryMin: rawMin !== '' ? Number(rawMin) : null,
      expectedSalaryMax: rawMax !== '' ? Number(rawMax) : null,
      expectedCities: splitCommaInput(String(fd.get('expectedCities') ?? '')),
      targetRoles: splitCommaInput(String(fd.get('targetRoles') ?? '')),
      workTypes: selectedWorkTypes,
      experienceRequirement: expReqRaw || null,
      focusKeywords: splitCommaInput(String(fd.get('focusKeywords') ?? '')),
      excludedIndustries: splitCommaInput(String(fd.get('excludedIndustries') ?? '')),
      excludedKeywords: splitCommaInput(String(fd.get('excludedKeywords') ?? '')),
      weights: {
        ...prefs.weights,
        salary: Number(fd.get('weight_salary') ?? prefs.weights.salary),
        location: Number(fd.get('weight_location') ?? prefs.weights.location),
        roleTitle: Number(fd.get('weight_roleTitle') ?? prefs.weights.roleTitle),
        skills: Number(fd.get('weight_skills') ?? prefs.weights.skills),
        keywords: Number(fd.get('weight_skills') ?? prefs.weights.keywords)
      }
    });

    void store.updateUserPreferences(sanitized);
  });

  form
    .querySelector<HTMLButtonElement>('[data-testid="reset-preferences-btn"]')
    ?.addEventListener('click', () => {
      void store.updateUserPreferences(sanitizeUserPreferences(null));
    });

  prefCard.appendChild(form);
  container.appendChild(prefCard);

  // 4. 当前页面已加载真实岗位评估列表（绝不展示单一总分，绝不伪造未加载岗位）
  const listCard = doc.createElement('section');
  listCard.className = 'js-card';

  const sortedAssessments = sortJobAssessments(
    loadedAssessments.map((a) => ({ assessment: a })),
    sortMode
  ).map((x) => x.assessment);

  listCard.innerHTML = `
    <div class="js-section-title">
      当前页面已加载岗位评估结果（共 <span data-testid="discovery-count-value">${sortedAssessments.length}</span> 个）
    </div>
  `;

  if (!isBossConnected || sortedAssessments.length === 0) {
    const emptyMsg = doc.createElement('div');
    emptyMsg.className = 'js-empty';
    emptyMsg.setAttribute('data-testid', 'discovery-unavailable-notice');
    emptyMsg.textContent = !isBossConnected
      ? '当前未连接到已打开的 BOSS 直聘岗位页面，无法获取岗位数据（插件不会脱离当前可访问页面获取或生成岗位）。'
      : '当前已加载页面中未检测到可解析的岗位列表数据；不在当前可见页面内的岗位无法获取。';
    listCard.appendChild(emptyMsg);
  } else {
    const itemsWrap = doc.createElement('div');
    itemsWrap.className = 'js-record-list';

    for (const item of sortedAssessments) {
      const card = doc.createElement('div');
      card.className = 'js-discovery-card';
      card.setAttribute('data-candidate-id', item.candidate.identity.id ?? '');

      const matchBadgeText =
        item.jobMatchScore !== null ? `匹配度 ${item.jobMatchScore}分` : '匹配度：未配置偏好';
      const qualityBadgeText = `信息完整质量 ${item.jobQualityScore}分`;
      const riskBadgeText = `风险评分 ${item.jobRiskScore}（${item.riskAction}）`;

      const missingNote =
        item.candidate.missingFields.length > 0
          ? `未提供字段：${item.candidate.missingFields.join('、')}`
          : '核心字段完整';

      card.innerHTML = `
        <div class="js-row-between">
          <div class="js-item-title">
            ${escapeHtml(item.candidate.title ?? '未提供岗位名称')}
            <span class="js-salary-tag">${escapeHtml(item.candidate.salaryText ?? '薪资未提供')}</span>
          </div>
          <div class="js-hint">
            ${escapeHtml(item.candidate.companyName ?? '企业未提供')} · ${escapeHtml(item.candidate.city ?? '地区未提供')}
          </div>
        </div>
        <div class="js-score-trio" data-testid="three-separate-scores">
          <span class="js-badge match">${escapeHtml(matchBadgeText)}</span>
          <span class="js-badge quality">${escapeHtml(qualityBadgeText)}</span>
          <span class="js-badge ${item.jobRiskScore > 0 ? 'risk' : 'safe'}">${escapeHtml(riskBadgeText)}</span>
        </div>
        ${
          item.recommendationReasons.length > 0
            ? `<div class="js-hint">推荐理由：${escapeHtml(item.recommendationReasons.join(' · '))}</div>`
            : ''
        }
        ${
          item.matchReasons.length > 0
            ? `<div class="js-hint">匹配明细：${escapeHtml(item.matchReasons.join('；'))}</div>`
            : ''
        }
        <div class="js-hint">信息完整度 (${Math.round(item.qualityAssessment.completenessRatio * 100)}%) — ${escapeHtml(missingNote)}</div>
        ${
          item.riskWarnings.length > 0
            ? `<div class="js-risk-alert">⚠️ 风险提示：${escapeHtml(item.riskWarnings.join('；'))}</div>`
            : ''
        }
      `;
      itemsWrap.appendChild(card);
    }
    listCard.appendChild(itemsWrap);
  }

  container.appendChild(listCard);
}
