import type {
  BossNativeSearchCriteria,
  DiscoveredJobRecord,
  DiscoveredJobStatus,
  DiscoveryCategoryFilter,
  DiscoveryPageSnapshot,
  EmploymentType,
  JobDiscoveryAssessment,
  SortMode,
  UserPreferences,
  WorkArrangement
} from '../../types/discovery';
import { uiError } from '../../core/diagnostics';
import { LocalStore } from '../../core/storage/local-store';
import {
  filterDiscoveredJobsByCategory,
  isHighMatchSafeJob
} from '../../features/discovery/discovery-store';
import {
  formatSortModeLabel,
  sortJobAssessments
} from '../../features/discovery/job-ranking';
import type {
  JobActivationAction,
  JobActivationResult
} from '../../features/discovery/native-job-bridge';
import {
  formatEmploymentTypeLabel,
  formatWorkArrangementLabel,
  hasConfiguredUserPreferences,
  sanitizeUserPreferences,
  serializePreferencesForCompare
} from '../../features/discovery/preference-model';
import {
  buildBossSearchCriteria,
  type ApplyBossSearchResult
} from '../../features/discovery/search-assistant';

export interface RenderJobDiscoveryTabOptions {
  isBossPageConnected?: boolean;
  snapshot?: DiscoveryPageSnapshot;
  forceExpandPreferences?: boolean;
  onActivateJob?: (
    jobId: string,
    action: JobActivationAction
  ) => Promise<JobActivationResult> | JobActivationResult;
  onManualRefresh?: () => Promise<void> | void;
  onApplyBossSearch?: (
    criteria: BossNativeSearchCriteria
  ) => Promise<ApplyBossSearchResult> | ApplyBossSearchResult;
}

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

const CATEGORY_DEFS: Array<{ id: DiscoveryCategoryFilter; label: string }> = [
  { id: 'all', label: '全部岗位' },
  { id: 'high_match', label: '高匹配' },
  { id: 'mid_low_match', label: '中低匹配' },
  { id: 'risk', label: '存在风险' },
  { id: 'incomplete', label: '信息不完整' },
  { id: 'new_only', label: '新发现' }
];

const EMPLOYMENT_TYPES: EmploymentType[] = ['full_time', 'part_time', 'internship'];
const WORK_ARRANGEMENTS: WorkArrangement[] = ['onsite', 'remote', 'hybrid'];

function synthesizeSnapshotFromAssessments(
  loadedAssessments: readonly JobDiscoveryAssessment[],
  isBossConnected: boolean
): DiscoveryPageSnapshot {
  const now = Date.now();
  const jobs: DiscoveredJobRecord[] = loadedAssessments.map((a, idx) => {
    const id = a.candidate.identity.id ?? a.candidate.identity.sessionKey ?? `fallback_${idx}`;
    const reasons = [...a.recommendationReasons, ...a.matchReasons].filter(
      (v, i, arr) => Boolean(v) && arr.indexOf(v) === i
    );
    return {
      id,
      source: 'boss',
      title: a.candidate.title ?? '未提供岗位名称',
      salary:
        a.candidate.salaryText ??
        (a.candidate.salaryStatus === 'font_obfuscated' ? '薪资受平台字体保护' : '薪资未公开'),
      company: a.candidate.companyName ?? '企业未提供',
      location: a.candidate.city ?? '地区未提供',
      matchScore: a.jobMatchScore,
      qualityScore: a.jobQualityScore,
      riskScore: a.jobRiskScore,
      reasons,
      mismatchReasons: [...a.mismatchReasons],
      warnings: [...a.riskWarnings],
      detailUrl: a.candidate.detailUrl ?? null,
      pageRoute: '',
      discoveredAt: now,
      lastSeenAt: now,
      status: 'analyzed',
      hasLiveElement: isBossConnected,
      isVisible: true,
      assessment: a
    };
  });

  return {
    lifecycle: !isBossConnected ? 'idle' : jobs.length > 0 ? 'ready' : 'empty',
    route: '',
    pageSupported: true,
    unsupportedReason: null,
    errorMessage: null,
    totalCount: jobs.length,
    highMatchCount: jobs.filter((j) => isHighMatchSafeJob(j)).length,
    riskCount: jobs.filter((j) => j.riskScore > 0 || j.assessment.riskAction !== 'PASS').length,
    newCount: jobs.filter((j) => j.status === 'new').length,
    incompleteCount: jobs.filter(
      (j) => j.qualityScore < 65 || j.assessment.candidate.missingFields.length >= 4
    ).length,
    lastUpdatedAt: now,
    jobs
  };
}

function formatJobStatusTag(status: DiscoveredJobStatus): { text: string; cls: string } | null {
  switch (status) {
    case 'new':
      return { text: '新发现', cls: 'is-new' };
    case 'viewed':
      return { text: '已定位查看', cls: 'is-viewed' };
    case 'saved':
      return { text: '已收藏', cls: 'is-contacted' };
    case 'contacted':
      return { text: '已沟通', cls: 'is-contacted' };
    case 'unavailable':
      return { text: '已失效', cls: '' };
    case 'analyzed':
      return null;
  }
}

function summarizePreferencesText(prefs: UserPreferences): string {
  const parts: string[] = [];
  if (prefs.targetRoles.length > 0) parts.push(`岗位：${prefs.targetRoles.join('/')}`);
  if (prefs.expectedCities.length > 0) parts.push(`城市：${prefs.expectedCities.join('/')}`);
  if (prefs.expectedSalaryMin !== null || prefs.expectedSalaryMax !== null) {
    const min = prefs.expectedSalaryMin !== null ? `${prefs.expectedSalaryMin}K` : '不限';
    const max = prefs.expectedSalaryMax !== null ? `${prefs.expectedSalaryMax}K` : '不限';
    parts.push(`月薪：${min}-${max}`);
  }
  if (prefs.employmentTypes.length > 0) {
    parts.push(prefs.employmentTypes.map(formatEmploymentTypeLabel).join('/'));
  }
  if (prefs.workArrangements.length > 0) {
    parts.push(prefs.workArrangements.map(formatWorkArrangementLabel).join('/'));
  }
  return parts.length > 0 ? parts.join(' · ') : '已配置排除词/经验偏好';
}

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

function renderSearchAssistantSection(
  hostCard: HTMLElement,
  doc: Document,
  container: HTMLElement,
  prefs: UserPreferences,
  options?: RenderJobDiscoveryTabOptions
): void {
  const hasPrefs = hasConfiguredUserPreferences(prefs);
  if (!hasPrefs) {
    hostCard.hidden = true;
    hostCard.innerHTML = '';
    return;
  }

  hostCard.hidden = false;
  const cityIdx = Number(container.getAttribute('data-search-city-idx') ?? '0') || 0;
  const roleIdx = Number(container.getAttribute('data-search-role-idx') ?? '0') || 0;
  const dismissedSig = container.getAttribute('data-search-dismissed-sig') ?? '';
  const currentPrefsSig = serializePreferencesForCompare(prefs);

  const criteria = buildBossSearchCriteria(prefs, {
    cityIndex: cityIdx,
    roleIndex: roleIdx
  });

  if (!criteria.canApplyToBossSearch && criteria.localOnlyScoringTerms.length === 0 && criteria.localOnlyExclusionTerms.length === 0) {
    hostCard.hidden = true;
    hostCard.innerHTML = '';
    return;
  }

  hostCard.innerHTML = '';

  if (dismissedSig === currentPrefsSig) {
    const collapsedRow = doc.createElement('div');
    collapsedRow.className = 'js-row-between';
    collapsedRow.innerHTML = `
      <span class="js-hint">🔎 BOSS 原生搜索辅助已暂存（当前仅对页面已加载岗位自动评分）</span>
    `;
    const reopenBtn = doc.createElement('button');
    reopenBtn.type = 'button';
    reopenBtn.className = 'js-mini-btn secondary';
    reopenBtn.setAttribute('data-testid', 'reopen-boss-search-btn');
    reopenBtn.textContent = '展开搜索建议';
    reopenBtn.addEventListener('click', () => {
      container.removeAttribute('data-search-dismissed-sig');
      renderSearchAssistantSection(hostCard, doc, container, prefs, options);
    });
    collapsedRow.appendChild(reopenBtn);
    hostCard.appendChild(collapsedRow);
    return;
  }

  const titleRow = doc.createElement('div');
  titleRow.className = 'js-section-title';
  titleRow.textContent = '🔎 基于偏好的 BOSS 原生搜索辅助（需您确认后执行）';
  hostCard.appendChild(titleRow);

  const box = doc.createElement('div');
  box.className = 'js-search-plan-box';

  const platformLines: string[] = [];
  if (criteria.queryKeyword) {
    const roleCountNote =
      criteria.allTargetRoles.length > 1
        ? `（${criteria.activeRoleIndex + 1}/${criteria.allTargetRoles.length}）`
        : '';
    platformLines.push(`目标岗位：<strong>${escapeHtml(criteria.queryKeyword)}</strong>${roleCountNote}`);
  }
  if (criteria.activeCity) {
    const cityCountNote =
      criteria.allCities.length > 1
        ? `（${criteria.activeCityIndex + 1}/${criteria.allCities.length}）`
        : '';
    platformLines.push(`城市：<strong>${escapeHtml(criteria.activeCity)}</strong>${cityCountNote}`);
  }
  if (criteria.salaryLabel) {
    platformLines.push(`期望薪资：<strong>${escapeHtml(criteria.salaryLabel)}</strong>`);
  }
  if (criteria.employmentLabel) {
    platformLines.push(`工作性质：<strong>${escapeHtml(criteria.employmentLabel)}</strong>`);
  }
  if (criteria.experienceLabel) {
    platformLines.push(`经验：<strong>${escapeHtml(criteria.experienceLabel)}</strong>`);
  }

  const localNotes = [
    ...criteria.localOnlyScoringTerms,
    ...criteria.localOnlyExclusionTerms
  ];

  box.innerHTML = `
    <div style="font-size:12px;color:#14532d;" data-testid="search-plan-platform-summary">
      ${
        platformLines.length > 0
          ? `可应用到 BOSS 搜索：${platformLines.join(' · ')}`
          : '未设置平台搜索关键词或城市（当前条件将在本地评分与过滤中生效）'
      }
    </div>
    ${
      localNotes.length > 0
        ? `<div class="js-hint" data-testid="search-plan-local-only-summary">仅本地二次评分/排除（不会错误塞入 BOSS 搜索框）：${escapeHtml(localNotes.join(' ； '))}</div>`
        : ''
    }
  `;

  const actionRow = doc.createElement('div');
  actionRow.className = 'js-inline-actions';
  actionRow.style.marginTop = '4px';

  const feedbackEl = doc.createElement('div');
  feedbackEl.className = 'js-hint';
  feedbackEl.setAttribute('data-testid', 'search-assistant-feedback');

  if (criteria.canApplyToBossSearch) {
    const applyBtn = doc.createElement('button');
    applyBtn.type = 'button';
    applyBtn.className = 'js-primary-btn';
    applyBtn.setAttribute('data-testid', 'apply-boss-search-btn');
    applyBtn.textContent = '应用到 BOSS 搜索';
    applyBtn.addEventListener('click', () => {
      if (!options?.onApplyBossSearch) {
        feedbackEl.textContent = '请先切换到已打开的 BOSS 直聘职位页面后再应用原生搜索。';
        return;
      }
      applyBtn.disabled = true;
      void Promise.resolve(options.onApplyBossSearch(criteria))
        .then((res) => {
          feedbackEl.textContent = res.message;
          feedbackEl.style.color = res.ok ? '#15803d' : '#b45309';
        })
        .catch((err) => {
          feedbackEl.textContent = '应用搜索条件失败，请在 BOSS 页面重试。';
          feedbackEl.style.color = '#dc2626';
          uiError(err);
        })
        .finally(() => {
          applyBtn.disabled = false;
        });
    });
    actionRow.appendChild(applyBtn);
  }

  if (criteria.allCities.length > 1) {
    const nextIdx = (criteria.activeCityIndex + 1) % criteria.allCities.length;
    const nextCityName = criteria.allCities[nextIdx];
    const nextCityBtn = doc.createElement('button');
    nextCityBtn.type = 'button';
    nextCityBtn.className = 'js-secondary-btn';
    nextCityBtn.setAttribute('data-testid', 'search-next-city-btn');
    nextCityBtn.textContent = `切换下一目标城市（${nextCityName}）`;
    nextCityBtn.addEventListener('click', () => {
      container.setAttribute('data-search-city-idx', String(nextIdx));
      renderSearchAssistantSection(hostCard, doc, container, prefs, options);
    });
    actionRow.appendChild(nextCityBtn);
  }

  if (criteria.allTargetRoles.length > 1) {
    const nextRoleIdx = (criteria.activeRoleIndex + 1) % criteria.allTargetRoles.length;
    const nextRoleName = criteria.allTargetRoles[nextRoleIdx];
    const nextRoleBtn = doc.createElement('button');
    nextRoleBtn.type = 'button';
    nextRoleBtn.className = 'js-secondary-btn';
    nextRoleBtn.setAttribute('data-testid', 'search-next-role-btn');
    nextRoleBtn.textContent = `切换目标岗位（${nextRoleName}）`;
    nextRoleBtn.addEventListener('click', () => {
      container.setAttribute('data-search-role-idx', String(nextRoleIdx));
      renderSearchAssistantSection(hostCard, doc, container, prefs, options);
    });
    actionRow.appendChild(nextRoleBtn);
  }

  const dismissBtn = doc.createElement('button');
  dismissBtn.type = 'button';
  dismissBtn.className = 'js-secondary-btn';
  dismissBtn.setAttribute('data-testid', 'dismiss-boss-search-btn');
  dismissBtn.textContent = '暂不应用';
  dismissBtn.addEventListener('click', () => {
    container.setAttribute('data-search-dismissed-sig', currentPrefsSig);
    renderSearchAssistantSection(hostCard, doc, container, prefs, options);
  });
  actionRow.appendChild(dismissBtn);

  box.appendChild(actionRow);
  box.appendChild(feedbackEl);
  hostCard.appendChild(box);
}

function renderLifecycleHeadline(
  snapshot: DiscoveryPageSnapshot,
  isBossConnected: boolean
): { html: string; isError: boolean } {
  if (!isBossConnected) {
    return {
      html: `当前已自动发现 <span data-testid="discovery-count-value">0</span> 个岗位（未连接 BOSS 页面）`,
      isError: false
    };
  }
  switch (snapshot.lifecycle) {
    case 'waiting-dom':
      return {
        html: `⏳ 正在识别页面岗位容器...（已发现 <span data-testid="discovery-count-value">${snapshot.totalCount}</span> 个）`,
        isError: false
      };
    case 'scanning':
      return {
        html: `🔄 正在自动分析页面真实岗位...（当前 <span data-testid="discovery-count-value">${snapshot.totalCount}</span> 个）`,
        isError: false
      };
    case 'error':
      return {
        html: `⚠️ 岗位分析异常：${escapeHtml(snapshot.errorMessage ?? '未知异常')}（并非平台无招聘信息，可点击右侧手动刷新重试；已缓存 <span data-testid="discovery-count-value">${snapshot.totalCount}</span> 个）`,
        isError: true
      };
    case 'unsupported':
      return {
        html: `ℹ️ 当前页面暂不支持岗位列表发现（<span data-testid="discovery-count-value">0</span> 个岗位）`,
        isError: false
      };
    case 'partial':
      return {
        html: `已自动发现当前页 <span data-testid="discovery-count-value">${snapshot.totalCount}</span> 个真实岗位（部分卡片字段受平台掩码保护，未假装匹配）`,
        isError: false
      };
    case 'empty':
      return {
        html: `当前页面尚未发现可识别岗位（共 <span data-testid="discovery-count-value">0</span> 个）`,
        isError: false
      };
    case 'ready':
    case 'idle':
    default:
      return {
        html: `已自动发现当前页 <span data-testid="discovery-count-value">${snapshot.totalCount}</span> 个真实可见岗位（自动增量更新，非全网虚拟搜索）`,
        isError: false
      };
  }
}

function renderAssessmentOverviewSection(
  listCard: HTMLElement,
  doc: Document,
  container: HTMLElement,
  snapshot: DiscoveryPageSnapshot,
  sortMode: SortMode,
  isBossConnected: boolean,
  options?: RenderJobDiscoveryTabOptions
): void {
  const activeCategory =
    (container.getAttribute('data-active-category') as DiscoveryCategoryFilter | null) ?? 'all';

  const visibleRecords = snapshot.jobs.filter((j) => j.isVisible);
  const sortedAll = sortJobAssessments(visibleRecords, sortMode);
  const filteredRecords = filterDiscoveredJobsByCategory(sortedAll, activeCategory);

  listCard.innerHTML = '';

  // 1. 顶部实时状态标题与补充“手动刷新”按钮（无需点击即可自动展开展示全部已发现岗位！）
  const headerRow = doc.createElement('div');
  headerRow.className = 'js-row-between';

  const headlineInfo = renderLifecycleHeadline(snapshot, isBossConnected);
  const titleEl = doc.createElement('div');
  titleEl.className = 'js-section-title';
  titleEl.setAttribute('data-testid', 'discovery-lifecycle-status');
  if (headlineInfo.isError) {
    titleEl.style.color = '#b91c1c';
  }
  titleEl.innerHTML = headlineInfo.html;
  headerRow.appendChild(titleEl);

  if (options?.onManualRefresh) {
    const refreshBtn = doc.createElement('button');
    refreshBtn.type = 'button';
    refreshBtn.className = 'js-mini-btn secondary';
    refreshBtn.setAttribute('data-testid', 'discovery-manual-refresh-btn');
    refreshBtn.textContent = '手动刷新';
    refreshBtn.addEventListener('click', () => {
      refreshBtn.disabled = true;
      void Promise.resolve(options.onManualRefresh?.())
        .catch(uiError)
        .finally(() => {
          refreshBtn.disabled = false;
        });
    });
    headerRow.appendChild(refreshBtn);
  }
  listCard.appendChild(headerRow);

  // 2. 结果分类筛选胶囊栏（全部 / 高匹配 / 中低匹配 / 存在风险 / 信息不完整 / 新发现）
  if (isBossConnected && sortedAll.length > 0) {
    const catBar = doc.createElement('div');
    catBar.className = 'js-cat-bar';
    catBar.setAttribute('data-testid', 'discovery-category-bar');

    for (const def of CATEGORY_DEFS) {
      const count = filterDiscoveredJobsByCategory(sortedAll, def.id).length;
      const pill = doc.createElement('button');
      pill.type = 'button';
      pill.className = `js-cat-pill ${activeCategory === def.id ? 'active' : ''}`;
      pill.setAttribute('data-testid', `cat-filter-${def.id}`);
      pill.textContent = `${def.label} (${count})`;
      pill.addEventListener('click', () => {
        container.setAttribute('data-active-category', def.id);
        renderAssessmentOverviewSection(
          listCard,
          doc,
          container,
          snapshot,
          sortMode,
          isBossConnected,
          options
        );
      });
      catBar.appendChild(pill);
    }
    listCard.appendChild(catBar);
  }

  // 3. 点击定位与跳转状态反馈提示条
  const feedbackBanner = doc.createElement('div');
  feedbackBanner.className = 'js-status-banner';
  feedbackBanner.setAttribute('data-testid', 'discovery-action-feedback');
  feedbackBanner.hidden = true;
  listCard.appendChild(feedbackBanner);

  const showFeedback = (msg: string, isErr: boolean) => {
    feedbackBanner.hidden = false;
    feedbackBanner.classList.toggle('is-error', isErr);
    feedbackBanner.textContent = msg;
  };

  // 4. 空状态 / 异常状态 / 不支持页面状态精确区分（绝不把扫描错误伪装成页面 0 岗位！）
  if (!isBossConnected) {
    const emptyMsg = doc.createElement('div');
    emptyMsg.className = 'js-empty';
    emptyMsg.setAttribute('data-testid', 'discovery-unavailable-notice');
    emptyMsg.textContent =
      '当前未连接到已打开的 BOSS 直聘岗位页面，无法获取岗位数据（插件仅在您浏览 BOSS 页面时自动分析真实可见岗位，绝不伪造岗位）。';
    listCard.appendChild(emptyMsg);
    return;
  }

  if (snapshot.lifecycle === 'error' && sortedAll.length === 0) {
    const errBox = doc.createElement('div');
    errBox.className = 'js-status-banner is-error';
    errBox.setAttribute('data-testid', 'discovery-error-notice');
    errBox.textContent = `岗位识别过程中发生异常（${snapshot.errorMessage ?? 'DOM 解析失败'}）。这不代表页面没有招聘岗位，请点击“手动刷新”或刷新页面重试。`;
    listCard.appendChild(errBox);
    return;
  }

  if (snapshot.lifecycle === 'unsupported' && sortedAll.length === 0) {
    const unsupBox = doc.createElement('div');
    unsupBox.className = 'js-empty';
    unsupBox.setAttribute('data-testid', 'discovery-unsupported-notice');
    unsupBox.textContent =
      snapshot.unsupportedReason ?? '当前页面暂不支持岗位列表发现，请前往 BOSS 职位列表或推荐页面。';
    listCard.appendChild(unsupBox);
    return;
  }

  if (sortedAll.length === 0) {
    const emptyMsg = doc.createElement('div');
    emptyMsg.className = 'js-empty';
    emptyMsg.setAttribute('data-testid', 'discovery-unavailable-notice');
    emptyMsg.textContent =
      snapshot.lifecycle === 'waiting-dom' || snapshot.lifecycle === 'scanning'
        ? '正在等待 BOSS 页面渲染岗位列表，识别完成后将自动展示...'
        : '当前已加载页面中未检测到可解析的岗位列表数据；不在当前可见页面内的岗位无法获取。';
    listCard.appendChild(emptyMsg);
    return;
  }

  if (filteredRecords.length === 0) {
    const catEmpty = doc.createElement('div');
    catEmpty.className = 'js-empty';
    catEmpty.setAttribute('data-testid', 'discovery-category-empty');
    catEmpty.textContent = '当前分类筛选下暂无岗位，可点击上方「全部岗位」查看其余已发现结果。';
    listCard.appendChild(catEmpty);
    return;
  }

  // 5. 自动渲染真实岗位卡片列表（无需手动点击展开，支持点击定位原生卡片与打开真实详情页沟通）
  const itemsWrap = doc.createElement('div');
  itemsWrap.className = 'js-record-list';
  itemsWrap.setAttribute('data-testid', 'discovery-job-list');

  for (const record of filteredRecords) {
    const item = record.assessment;
    const hasRisk = record.riskScore > 0 || item.riskAction !== 'PASS';
    const highMatchSafe = isHighMatchSafeJob(record);

    const card = doc.createElement('div');
    card.className = [
      'js-discovery-card',
      highMatchSafe ? 'is-high-match-safe' : '',
      hasRisk ? 'has-risk-signal' : '',
      record.status === 'unavailable' ? 'is-unavailable' : ''
    ]
      .filter(Boolean)
      .join(' ');
    card.setAttribute('data-job-id', record.id);
    card.setAttribute('data-candidate-id', item.candidate.identity.id ?? record.id);

    const matchBadgeText =
      record.matchScore !== null ? `匹配度 ${record.matchScore}分` : '匹配度：未配置偏好';
    // 高匹配但存在风险或命中排除项时，绝不展示绿色安全高亮，改用警示/中性样式
    const matchBadgeCls =
      record.matchScore === null
        ? 'js-badge match neutral'
        : hasRisk || item.excludedHit
          ? 'js-badge match caution'
          : 'js-badge match';

    const qualityBadgeText = `信息完整度 ${record.qualityScore}%`;
    const riskBadgeText = `风险评分 ${record.riskScore}（${item.riskAction}）`;
    const stateTag = formatJobStatusTag(record.status);

    const primarySummaryReasons = record.reasons.slice(0, 2);
    const primaryMismatchReasons = record.mismatchReasons.slice(0, 2);
    const missingNote =
      item.candidate.missingFields.length > 0
        ? `页面未披露：${item.candidate.missingFields.join('、')}`
        : '核心字段披露完整';

    card.innerHTML = `
      <div class="js-row-between">
        <div class="js-item-title">
          <span data-testid="discovered-job-title">${escapeHtml(record.title)}</span>
          <span class="js-salary-tag">${escapeHtml(record.salary)}</span>
          ${
            stateTag
              ? `<span class="js-job-state-tag ${stateTag.cls}" data-testid="discovered-job-status">${escapeHtml(stateTag.text)}</span>`
              : ''
          }
        </div>
        <div class="js-hint">
          ${escapeHtml(record.company)} · ${escapeHtml(record.location)}
        </div>
      </div>
      <div class="js-score-trio" data-testid="three-separate-scores">
        <span class="${matchBadgeCls}">${escapeHtml(matchBadgeText)}</span>
        <span class="js-badge quality">${escapeHtml(qualityBadgeText)}</span>
        <span class="js-badge ${hasRisk ? 'risk' : 'safe'}">${escapeHtml(riskBadgeText)}</span>
      </div>
      ${
        primarySummaryReasons.length > 0
          ? `<div class="js-hint">推荐/匹配：${escapeHtml(primarySummaryReasons.join(' · '))}</div>`
          : ''
      }
      ${
        primaryMismatchReasons.length > 0
          ? `<div class="js-hint" style="color:#92400e;">不符项：${escapeHtml(primaryMismatchReasons.join('；'))}</div>`
          : ''
      }
      ${
        record.warnings.length > 0
          ? `<div class="js-risk-alert">⚠️ 独立风险提示：${escapeHtml(record.warnings.join('；'))}</div>`
          : ''
      }
      <details class="js-card-more" style="font-size:11px;color:#64748b;">
        <summary style="cursor:pointer;user-select:none;">展开评分依据与完整度明细</summary>
        <div style="margin-top:4px;display:flex;flex-direction:column;gap:2px;">
          <div>完整度 (${Math.round(item.qualityAssessment.completenessRatio * 100)}%) — ${escapeHtml(missingNote)}</div>
          ${
            item.matchReasons.length > 0
              ? `<div>全部匹配项：${escapeHtml(item.matchReasons.join('；'))}</div>`
              : ''
          }
          ${
            item.mismatchReasons.length > 0
              ? `<div>全部不符项：${escapeHtml(item.mismatchReasons.join('；'))}</div>`
              : ''
          }
        </div>
      </details>
      <div class="js-card-actions">
        <span class="js-hint" style="font-size:10.5px;">点击定位真实岗位后使用 BOSS 原生「立即沟通」</span>
        <div class="js-inline-actions">
          <button type="button" class="js-mini-btn" data-action="locate-native-job">🎯 定位原岗位去沟通</button>
          ${
            record.detailUrl
              ? `<button type="button" class="js-mini-btn secondary" data-action="open-detail-url">↗ 职位详情页</button>`
              : ''
          }
        </div>
      </div>
    `;

    const detailsEl = card.querySelector('details.js-card-more');
    detailsEl?.addEventListener('click', (ev) => {
      ev.stopPropagation();
    });

    const triggerActivation = (action: JobActivationAction) => {
      if (!options?.onActivateJob) {
        if (action === 'open_detail_url' && record.detailUrl) {
          doc.defaultView?.open(record.detailUrl, '_blank', 'noopener,noreferrer');
          return;
        }
        showFeedback('当前面板未绑定页面定位处理器，请在 BOSS 页面内点击对应岗位卡片。', true);
        return;
      }
      void Promise.resolve(options.onActivateJob(record.id, action))
        .then((res) => {
          showFeedback(res.message, !res.ok);
        })
        .catch((err) => {
          showFeedback('定位原生岗位时发生异常，请刷新页面后重试。', true);
          uiError(err);
        });
    };

    card
      .querySelector<HTMLButtonElement>('[data-action="locate-native-job"]')
      ?.addEventListener('click', (ev) => {
        ev.stopPropagation();
        triggerActivation('locate_or_open');
      });

    card
      .querySelector<HTMLButtonElement>('[data-action="open-detail-url"]')
      ?.addEventListener('click', (ev) => {
        ev.stopPropagation();
        triggerActivation('open_detail_url');
      });

    card.addEventListener('click', () => {
      triggerActivation('locate_or_open');
    });

    itemsWrap.appendChild(card);
  }

  listCard.appendChild(itemsWrap);
}

/**
 * UI 功能区 3：岗位发现中心 + BOSS 原生搜索辅助 + 一次性求职偏好配置（JobShield 2.1）
 * - 扫描完成后在顶部自动渲染全部真实已发现岗位列表，无需点击“生成列表”或手动展开 >8 条折叠框
 * - 每张推荐卡片关联真实 BOSS 原生岗位节点与真实 detailUrl，点击直接定位原职位衔接 BOSS 原生“立即沟通”
 * - 根据已保存偏好生成需用户确认的 BOSS 原生搜索建议（平台筛选条件与本地二次评分条件严格分离）
 * - 动态加载新岗位刷新面板时保留未提交偏好表单草稿，杜绝输入丢失
 */
export function renderJobDiscoveryTab(
  container: HTMLElement,
  store: LocalStore,
  loadedAssessments: readonly JobDiscoveryAssessment[],
  options?: RenderJobDiscoveryTabOptions
): void {
  const doc = container.ownerDocument ?? document;
  const prefs = store.getUserPreferences();
  const hasPrefs = hasConfiguredUserPreferences(prefs);
  const prefsSignature = serializePreferencesForCompare(prefs);
  const { sortMode } = store.getDiscoveryState();
  const isBossConnected = options?.isBossPageConnected ?? true;
  const snapshot =
    options?.snapshot ?? synthesizeSnapshotFromAssessments(loadedAssessments, isBossConnected);

  // 若当前容器已挂载表单，仅增量更新自动发现列表、排序栏与搜索辅助区；仅在已持久化偏好确实改变时才同步表单，保留未提交草稿！
  const existingForm = container.querySelector<HTMLFormElement>('[data-testid="preference-form"]');
  const existingSortGroup = container.querySelector<HTMLElement>('[data-role="sort-btn-group"]');
  const existingOverviewCard = container.querySelector<HTMLElement>(
    '[data-role="discovery-overview-card"]'
  );
  const existingSearchCard = container.querySelector<HTMLElement>(
    '[data-testid="boss-search-assistant-card"]'
  );
  const existingPrefDetails = container.querySelector<HTMLDetailsElement>(
    '[data-testid="preference-editor-collapse"]'
  );
  const existingPrefSummaryText = container.querySelector<HTMLElement>(
    '[data-role="pref-collapse-summary-text"]'
  );

  if (existingForm && existingSortGroup && existingOverviewCard && existingSearchCard) {
    const lastRenderedSig = existingForm.getAttribute('data-prefs-signature');
    if (lastRenderedSig !== prefsSignature) {
      populateFormFromPreferences(existingForm, prefs);
      existingForm.setAttribute('data-prefs-signature', prefsSignature);
      container.removeAttribute('data-search-dismissed-sig');
    }
    if (existingPrefSummaryText) {
      existingPrefSummaryText.textContent = hasPrefs
        ? `⚙️ 求职偏好已生效（${summarizePreferencesText(prefs)}）— 点击修改`
        : '⚙️ 配置我的求职偏好（一次配置持续生效，未填写的字段绝不作默认假设）';
    }
    if (options?.forceExpandPreferences && existingPrefDetails) {
      existingPrefDetails.open = true;
    }
    renderSortButtonGroup(existingSortGroup, doc, store, sortMode);
    renderSearchAssistantSection(existingSearchCard, doc, container, prefs, options);
    renderAssessmentOverviewSection(
      existingOverviewCard,
      doc,
      container,
      snapshot,
      sortMode,
      isBossConnected,
      options
    );
    return;
  }

  container.innerHTML = '';

  // 1. 顶部实时岗位发现中心列表（默认自动展开渲染全部真实岗位，无需手动点击生成！）
  const listCard = doc.createElement('section');
  listCard.className = 'js-card';
  listCard.setAttribute('data-role', 'discovery-overview-card');
  renderAssessmentOverviewSection(
    listCard,
    doc,
    container,
    snapshot,
    sortMode,
    isBossConnected,
    options
  );
  container.appendChild(listCard);

  // 2. 基于用户偏好的 BOSS 原生搜索辅助确认卡片
  const searchAssistantCard = doc.createElement('section');
  searchAssistantCard.className = 'js-card';
  searchAssistantCard.setAttribute('data-testid', 'boss-search-assistant-card');
  renderSearchAssistantSection(searchAssistantCard, doc, container, prefs, options);
  container.appendChild(searchAssistantCard);

  // 3. 本地排序切换区
  const sortCard = doc.createElement('section');
  sortCard.className = 'js-card';
  sortCard.innerHTML = `
    <div class="js-section-title">本地展示排序方式（不修改平台原始招聘数据）</div>
  `;
  const sortBtnGroup = doc.createElement('div');
  sortBtnGroup.className = 'js-inline-actions';
  sortBtnGroup.style.marginTop = '6px';
  sortBtnGroup.setAttribute('data-role', 'sort-btn-group');
  renderSortButtonGroup(sortBtnGroup, doc, store, sortMode);
  sortCard.appendChild(sortBtnGroup);
  container.appendChild(sortCard);

  // 4. 一次性求职偏好设置（未配置时默认展开引导首次设置；已配置后收纳为单行摘要避免挤压岗位列表，随时点击展开修改）
  const prefCard = doc.createElement('section');
  prefCard.className = 'js-card';

  const prefDetails = doc.createElement('details');
  prefDetails.setAttribute('data-testid', 'preference-editor-collapse');
  prefDetails.open = Boolean(options?.forceExpandPreferences) || !hasPrefs;

  const prefSummary = doc.createElement('summary');
  prefSummary.className = 'js-section-title';
  prefSummary.style.cursor = 'pointer';
  const summarySpan = doc.createElement('span');
  summarySpan.setAttribute('data-role', 'pref-collapse-summary-text');
  summarySpan.textContent = hasPrefs
    ? `⚙️ 求职偏好已生效（${summarizePreferencesText(prefs)}）— 点击修改`
    : '⚙️ 配置我的求职偏好（一次配置持续生效，未填写的字段绝不作默认假设）';
  prefSummary.appendChild(summarySpan);
  prefDetails.appendChild(prefSummary);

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
          placeholder="如：福州，泉州，莆田" />
      </label>
      <label class="js-field">
        <span>目标岗位（逗号分隔）</span>
        <input type="text" name="targetRoles" data-testid="pref-roles"
          placeholder="如：新媒体运营，前端开发" />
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
          placeholder="如：TypeScript，短视频，剪辑" />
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
        container.removeAttribute('data-search-dismissed-sig');
        container.setAttribute('data-search-city-idx', '0');
        container.setAttribute('data-search-role-idx', '0');
        populateFormFromPreferences(form, committed);
        form.setAttribute('data-prefs-signature', serializePreferencesForCompare(committed));
        setStatus('✓ 偏好已保存并通过校验，当前页岗位已自动重评，上方可确认应用 BOSS 搜索', false);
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
        container.removeAttribute('data-search-dismissed-sig');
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

  prefDetails.appendChild(form);
  prefCard.appendChild(prefDetails);
  container.appendChild(prefCard);

  // 5. 三分离原则与数据边界说明
  const noticeCard = doc.createElement('section');
  noticeCard.className = 'js-card';
  noticeCard.innerHTML = `
    <div class="js-safety-banner" data-testid="discovery-separation-notice">
      📌 核心说明：<strong>岗位匹配度</strong>、<strong>信息完整质量</strong>与<strong>风险评估</strong>三项指标严格独立计算。匹配度高绝不代表招聘安全；命中诈骗风险的岗位仍会被优先提示或拦截。
    </div>
    <div class="js-hint" style="margin-top:6px;" data-testid="discovery-data-boundary-notice">
      🔒 数据边界：仅分析当前页面已正常加载的真实岗位，未填偏好绝不擅自假设，绝不伪造岗位或未经确认自动批量搜索/投递。
    </div>
  `;
  container.appendChild(noticeCard);
}
