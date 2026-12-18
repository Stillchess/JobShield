import type {
  EmploymentType,
  JobDiscoveryAssessment,
  SortMode,
  UserPreferences,
  WorkArrangement
} from '../../types/discovery';
import { uiError } from '../../core/diagnostics';
import { LocalStore } from '../../core/storage/local-store';
import {
  formatSortModeLabel,
  sortJobAssessments
} from '../../features/discovery/job-ranking';
import {
  formatEmploymentTypeLabel,
  formatWorkArrangementLabel,
  sanitizeUserPreferences,
  serializePreferencesForCompare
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

const EMPLOYMENT_TYPES: EmploymentType[] = ['full_time', 'part_time', 'internship'];
const WORK_ARRANGEMENTS: WorkArrangement[] = ['onsite', 'remote', 'hybrid'];

function populateFormFromPreferences(form: HTMLFormElement, prefs: UserPreferences): void {
  const setVal = (selector: string, val: string) => {
    const el = form.querySelector<HTMLInputElement | HTMLSelectElement>(selector);
    if (el) el.value = val;
  };

  setVal(
    '[name="expectedSalaryMin"]',
    prefs.expectedSalaryMin !== null ? String(prefs.expectedSalaryMin) : ''
  );
  setVal(
    '[name="expectedSalaryMax"]',
    prefs.expectedSalaryMax !== null ? String(prefs.expectedSalaryMax) : ''
  );
  setVal('[name="expectedCities"]', prefs.expectedCities.join('，'));
  setVal('[name="targetRoles"]', prefs.targetRoles.join('，'));
  setVal('[name="experienceRequirement"]', prefs.experienceRequirement ?? '');
  setVal('[name="focusKeywords"]', prefs.focusKeywords.join('，'));
  setVal('[name="excludedIndustries"]', prefs.excludedIndustries.join('，'));
  setVal('[name="excludedKeywords"]', prefs.excludedKeywords.join('，'));

  for (const et of EMPLOYMENT_TYPES) {
    const cb = form.querySelector<HTMLInputElement>(`[name="employmentType_${et}"]`);
    if (cb) cb.checked = prefs.employmentTypes.includes(et);
  }
  for (const wa of WORK_ARRANGEMENTS) {
    const cb = form.querySelector<HTMLInputElement>(`[name="workArrangement_${wa}"]`);
    if (cb) cb.checked = prefs.workArrangements.includes(wa);
  }
}

function renderSortButtonGroup(
  groupEl: HTMLElement,
  doc: Document,
  store: LocalStore,
  sortMode: SortMode
): void {
  groupEl.innerHTML = '';
  for (const mode of SORT_MODES) {
    const btn = doc.createElement('button');
    btn.type = 'button';
    btn.className = mode === sortMode ? 'js-primary-btn' : 'js-secondary-btn';
    btn.setAttribute('data-testid', `sort-mode-${mode}`);
    btn.textContent = formatSortModeLabel(mode);
    btn.addEventListener('click', () => {
      void store.updateDiscoveryState({ sortMode: mode }).catch(uiError);
    });
    groupEl.appendChild(btn);
  }
}

function renderAssessmentOverviewSection(
  listCard: HTMLElement,
  doc: Document,
  loadedAssessments: readonly JobDiscoveryAssessment[],
  sortMode: SortMode,
  isBossConnected: boolean
): void {
  const sortedAssessments = sortJobAssessments(
    loadedAssessments.map((a) => ({ assessment: a })),
    sortMode
  ).map((x) => x.assessment);

  listCard.innerHTML = '';

  const details = doc.createElement('details');
  details.open = sortedAssessments.length <= 8;

  const summary = doc.createElement('summary');
  summary.className = 'js-section-title';
  summary.style.cursor = 'pointer';
  summary.innerHTML = `
    当前页自动分析概览（共 <span data-testid="discovery-count-value">${sortedAssessments.length}</span> 个真实可见岗位，无需每次打开面板操作）
  `;
  details.appendChild(summary);

  if (!isBossConnected || sortedAssessments.length === 0) {
    details.open = true;
    const emptyMsg = doc.createElement('div');
    emptyMsg.className = 'js-empty';
    emptyMsg.setAttribute('data-testid', 'discovery-unavailable-notice');
    emptyMsg.textContent = !isBossConnected
      ? '当前未连接到已打开的 BOSS 直聘岗位页面，无法获取岗位数据（插件仅在您浏览 BOSS 页面时自动就地标记真实可见岗位，绝不伪造岗位）。'
      : '当前已加载页面中未检测到可解析的岗位列表数据；不在当前可见页面内的岗位无法获取。';
    details.appendChild(emptyMsg);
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
            ? `<div class="js-hint">匹配说明：${escapeHtml(item.matchReasons.join('；'))}</div>`
            : ''
        }
        ${
          item.mismatchReasons.length > 0
            ? `<div class="js-hint">不符项说明：${escapeHtml(item.mismatchReasons.join('；'))}</div>`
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
    details.appendChild(itemsWrap);
  }

  listCard.appendChild(details);
}

/**
 * UI 功能区 3：一次配置求职偏好与本地排序设置（JobShield 2.0）
 * - 用户只需配置一次求职偏好，之后正常浏览 BOSS 页面即可自动高亮匹配岗位
 * - 普通用户界面仅暴露 9 项核心求职条件（工作性质与办公方式独立并存），内部权重采用经测试默认值
 * - 动态加载新岗位触发面板刷新时，保留用户正在编辑的未提交表单草稿，杜绝输入丢失
 * - 真正等待持久化并回读校验结果，明确展示成功或失败状态，防止连续点击竞争
 */
export function renderJobDiscoveryTab(
  container: HTMLElement,
  store: LocalStore,
  loadedAssessments: readonly JobDiscoveryAssessment[],
  options?: { isBossPageConnected?: boolean }
): void {
  const doc = container.ownerDocument ?? document;
  const prefs = store.getUserPreferences();
  const prefsSignature = serializePreferencesForCompare(prefs);
  const { sortMode } = store.getDiscoveryState();
  const isBossConnected = options?.isBossPageConnected ?? true;

  // 若当前容器已挂载表单，仅增量更新排序栏与岗位概览；仅在已持久化偏好确实改变时才同步表单，保留未提交草稿！
  const existingForm = container.querySelector<HTMLFormElement>('[data-testid="preference-form"]');
  const existingSortGroup = container.querySelector<HTMLElement>('[data-role="sort-btn-group"]');
  const existingOverviewCard = container.querySelector<HTMLElement>(
    '[data-role="discovery-overview-card"]'
  );

  if (existingForm && existingSortGroup && existingOverviewCard) {
    const lastRenderedSig = existingForm.getAttribute('data-prefs-signature');
    if (lastRenderedSig !== prefsSignature) {
      populateFormFromPreferences(existingForm, prefs);
      existingForm.setAttribute('data-prefs-signature', prefsSignature);
    }
    renderSortButtonGroup(existingSortGroup, doc, store, sortMode);
    renderAssessmentOverviewSection(
      existingOverviewCard,
      doc,
      loadedAssessments,
      sortMode,
      isBossConnected
    );
    return;
  }

  container.innerHTML = '';

  // 1. 一次性配置引导、三分离原则与数据边界说明
  const noticeCard = doc.createElement('section');
  noticeCard.className = 'js-card';
  noticeCard.innerHTML = `
    <div class="js-section-title">求职偏好设置（一次配置，浏览 BOSS 页面时后台自动标记）</div>
    <div class="js-safety-banner" data-testid="discovery-separation-notice">
      📌 核心说明：<strong>岗位匹配度</strong>、<strong>信息完整质量</strong>与<strong>风险评估</strong>三项指标严格独立计算。匹配度高绝不代表招聘安全；命中诈骗风险的岗位仍会被优先提示或拦截。
    </div>
    <div class="js-hint" style="margin-top:6px;" data-testid="discovery-data-boundary-notice">
      🔒 数据边界：配置保存后无需反复打开本面板；仅对您正常浏览已加载的真实岗位就地标注与本地排序，未填偏好绝不擅自假设，绝不伪造岗位。
    </div>
  `;
  container.appendChild(noticeCard);

  // 2. 用户核心求职偏好表单（9 项实用维度，工作性质与办公方式独立建模，隐藏复杂内部权重）
  const prefCard = doc.createElement('section');
  prefCard.className = 'js-card';
  prefCard.innerHTML = `
    <div class="js-section-title">我的求职偏好（未填写的字段不会作任何默认假设）</div>
  `;

  const form = doc.createElement('form');
  form.className = 'js-pref-form';
  form.setAttribute('data-testid', 'preference-form');
  form.setAttribute('data-prefs-signature', prefsSignature);
  form.innerHTML = `
    <div class="js-form-grid">
      <label class="js-field">
        <span>期望基础月薪下限（K/月，可留空）</span>
        <input type="number" min="0" step="0.5" name="expectedSalaryMin" data-testid="pref-salary-min"
          placeholder="未填写不假设" />
      </label>
      <label class="js-field">
        <span>期望基础月薪上限（K/月，可留空）</span>
        <input type="number" min="0" step="0.5" name="expectedSalaryMax" data-testid="pref-salary-max"
          placeholder="未填写不假设" />
      </label>
      <label class="js-field">
        <span>期望城市（逗号分隔）</span>
        <input type="text" name="expectedCities" data-testid="pref-cities"
          placeholder="如：杭州，上海" />
      </label>
      <label class="js-field">
        <span>目标岗位（逗号分隔）</span>
        <input type="text" name="targetRoles" data-testid="pref-roles"
          placeholder="如：前端开发，全栈工程师" />
      </label>
      <label class="js-field">
        <span>经验要求</span>
        <select name="experienceRequirement" data-testid="pref-experience">
          <option value="">未设置（不作假设）</option>
          <option value="在校/应届">在校/应届</option>
          <option value="1-3年">1-3年</option>
          <option value="3-5年">3-5年</option>
          <option value="5-10年">5-10年</option>
          <option value="经验不限">经验不限</option>
        </select>
      </label>
      <label class="js-field">
        <span>关注技能（逗号分隔）</span>
        <input type="text" name="focusKeywords" data-testid="pref-focus-keywords"
          placeholder="如：TypeScript，React，Node.js" />
      </label>
      <label class="js-field">
        <span>排除行业（逗号分隔）</span>
        <input type="text" name="excludedIndustries" data-testid="pref-excluded-industries"
          placeholder="如：外包，催收" />
      </label>
      <label class="js-field">
        <span>排除关键词（逗号分隔）</span>
        <input type="text" name="excludedKeywords" data-testid="pref-excluded-keywords"
          placeholder="如：驻场，大小周，电销" />
      </label>
    </div>
    <div class="js-worktype-row">
      <span class="js-item-title">工作性质：</span>
      ${EMPLOYMENT_TYPES.map(
        (et) => `
        <label class="js-inline-check">
          <input type="checkbox" name="employmentType_${et}" data-testid="pref-employment-${et}" value="${et}" />
          <span>${formatEmploymentTypeLabel(et)}</span>
        </label>
      `
      ).join('')}
    </div>
    <div class="js-worktype-row">
      <span class="js-item-title">办公方式：</span>
      ${WORK_ARRANGEMENTS.map(
        (wa) => `
        <label class="js-inline-check">
          <input type="checkbox" name="workArrangement_${wa}" data-testid="pref-arrangement-${wa}" value="${wa}" />
          <span>${formatWorkArrangementLabel(wa)}</span>
        </label>
      `
      ).join('')}
    </div>
    <div class="js-inline-actions" style="margin-top:10px;">
      <button type="submit" class="js-primary-btn" data-testid="save-preferences-btn">保存求职偏好</button>
      <button type="button" class="js-secondary-btn" data-testid="reset-preferences-btn">清空所有偏好</button>
      <span class="js-hint" data-testid="preference-save-status" aria-live="polite"></span>
    </div>
  `;

  populateFormFromPreferences(form, prefs);

  const saveBtn = form.querySelector<HTMLButtonElement>('[data-testid="save-preferences-btn"]')!;
  const resetBtn = form.querySelector<HTMLButtonElement>('[data-testid="reset-preferences-btn"]')!;
  const statusEl = form.querySelector<HTMLElement>('[data-testid="preference-save-status"]')!;
  let isSaving = false;

  const setStatus = (msg: string, isError: boolean) => {
    statusEl.textContent = msg;
    statusEl.style.color = isError ? '#dc2626' : '#15803d';
  };

  form.addEventListener('submit', (ev) => {
    ev.preventDefault();
    if (isSaving) return;

    const fd = new FormData(form);
    const rawMin = String(fd.get('expectedSalaryMin') ?? '').trim();
    const rawMax = String(fd.get('expectedSalaryMax') ?? '').trim();
    const parsedMin = rawMin !== '' ? Number(rawMin) : null;
    const parsedMax = rawMax !== '' ? Number(rawMax) : null;

    if (
      (parsedMin !== null && (!Number.isFinite(parsedMin) || parsedMin < 0)) ||
      (parsedMax !== null && (!Number.isFinite(parsedMax) || parsedMax < 0))
    ) {
      setStatus('保存失败：期望月薪请输入大于等于 0 的有效数字', true);
      return;
    }

    const selectedEmploymentTypes = EMPLOYMENT_TYPES.filter(
      (et) => fd.get(`employmentType_${et}`) !== null
    );
    const selectedArrangements = WORK_ARRANGEMENTS.filter(
      (wa) => fd.get(`workArrangement_${wa}`) !== null
    );
    const expReqRaw = String(fd.get('experienceRequirement') ?? '').trim();

    // 保留存储中已有的内部默认权重，绝不把 skills 权重误映射到 keywords
    const currentWeights = store.getUserPreferences().weights;
    const sanitized = sanitizeUserPreferences({
      expectedSalaryMin: parsedMin,
      expectedSalaryMax: parsedMax,
      expectedCities: splitCommaInput(String(fd.get('expectedCities') ?? '')),
      targetRoles: splitCommaInput(String(fd.get('targetRoles') ?? '')),
      employmentTypes: selectedEmploymentTypes,
      workArrangements: selectedArrangements,
      experienceRequirement: expReqRaw || null,
      focusKeywords: splitCommaInput(String(fd.get('focusKeywords') ?? '')),
      excludedIndustries: splitCommaInput(String(fd.get('excludedIndustries') ?? '')),
      excludedKeywords: splitCommaInput(String(fd.get('excludedKeywords') ?? '')),
      weights: currentWeights
    });

    isSaving = true;
    saveBtn.disabled = true;
    resetBtn.disabled = true;
    setStatus('正在保存并校验...', false);

    void store
      .updateUserPreferences(sanitized)
      .then((committed) => {
        populateFormFromPreferences(form, committed);
        form.setAttribute('data-prefs-signature', serializePreferencesForCompare(committed));
        setStatus('✓ 偏好已保存并通过校验，当前页面岗位已自动更新', false);
      })
      .catch((err: unknown) => {
        const msg = err instanceof Error ? err.message : '未知存储错误';
        setStatus(`保存失败：${msg}`, true);
      })
      .finally(() => {
        isSaving = false;
        saveBtn.disabled = false;
        resetBtn.disabled = false;
      });
  });

  resetBtn.addEventListener('click', () => {
    if (isSaving) return;
    isSaving = true;
    saveBtn.disabled = true;
    resetBtn.disabled = true;

    void store
      .updateUserPreferences(sanitizeUserPreferences(null))
      .then((cleared) => {
        populateFormFromPreferences(form, cleared);
        form.setAttribute('data-prefs-signature', serializePreferencesForCompare(cleared));
        setStatus('✓ 已清空所有求职偏好', false);
      })
      .catch((err: unknown) => {
        const msg = err instanceof Error ? err.message : '未知存储错误';
        setStatus(`清空失败：${msg}`, true);
      })
      .finally(() => {
        isSaving = false;
        saveBtn.disabled = false;
        resetBtn.disabled = false;
      });
  });

  prefCard.appendChild(form);
  container.appendChild(prefCard);

  // 3. 本地排序切换区
  const sortCard = doc.createElement('section');
  sortCard.className = 'js-card';
  sortCard.innerHTML = `
    <div class="js-section-title">本地展示排序方式（不修改平台原始招聘数据）</div>
  `;

  const sortBtnGroup = doc.createElement('div');
  sortBtnGroup.className = 'js-inline-actions';
  sortBtnGroup.style.marginTop = '8px';
  sortBtnGroup.setAttribute('data-role', 'sort-btn-group');
  renderSortButtonGroup(sortBtnGroup, doc, store, sortMode);
  sortCard.appendChild(sortBtnGroup);
  container.appendChild(sortCard);

  // 4. 当前页面自动分析概览（辅助折叠视图，日常浏览直接在 BOSS 岗位卡片上查看轻量标记）
  const listCard = doc.createElement('section');
  listCard.className = 'js-card';
  listCard.setAttribute('data-role', 'discovery-overview-card');
  renderAssessmentOverviewSection(listCard, doc, loadedAssessments, sortMode, isBossConnected);
  container.appendChild(listCard);
}
