import type {
  BossNativeSearchCriteria,
  EmploymentType,
  UserPreferences
} from '../../types/discovery';
import {
  formatEmploymentTypeLabel,
  formatWorkArrangementLabel
} from './preference-model';

export interface SearchPlanSelection {
  cityIndex?: number;
  roleIndex?: number;
}

export interface ApplyBossSearchOptions {
  /** 当当前页面不存在可见搜索框时，是否允许跳转至 BOSS 公开职位搜索页 URL（仅在用户主动点击确认后使用） */
  allowPublicSearchUrlNavigation?: boolean;
  navigateToUrl?: (url: string) => void;
}

export interface ApplyBossSearchResult {
  ok: boolean;
  method: 'native_dom_controls' | 'public_search_url' | 'no_applicable_controls';
  appliedConditions: string[];
  localOnlyNotes: string[];
  unmatchedPlatformControls: string[];
  targetUrl: string | null;
  message: string;
}

const BOSS_SEARCH_INPUT_SELECTORS = [
  'input.ipt-search',
  '.search-input-box input[type="text"]',
  '.search-input-box input:not([type="hidden"])',
  '.job-search-box input.ipt-search',
  'input[placeholder*="搜索职位"]',
  '[data-jobshield-role="boss-search-input"]'
];

const BOSS_SEARCH_BUTTON_SELECTORS = [
  'button.btn-search',
  'a.btn-search',
  '.job-search-box .btn-search',
  '.search-btn',
  '[ka="search_box_index"]',
  '[data-jobshield-role="boss-search-submit"]'
];

const BOSS_FILTER_CONTAINER_SELECTORS = [
  '.condition-filter-box',
  '.filter-select-box',
  '.job-search-wrapper',
  '.city-area-select',
  '[data-jobshield-role="boss-filter-bar"]'
];

/**
 * 常见城市标准公开行政编码映射（仅用于页面无城市筛选 DOM 控件且用户确认跳转到公开 /web/geek/jobs 搜索页时，
 * 优先从当前页面真实 <a href*="city="> 提取，提取不到才回退标准公开城市码，绝不伪造搜索结果）
 */
const PUBLIC_BOSS_CITY_CODES: Readonly<Record<string, string>> = Object.freeze({
  全国: '100010000',
  北京: '101010100',
  上海: '101020100',
  广州: '101280100',
  深圳: '101280600',
  杭州: '101210100',
  成都: '101270100',
  武汉: '101200100',
  南京: '101190100',
  苏州: '101190400',
  西安: '101110100',
  重庆: '101040100',
  长沙: '101250100',
  天津: '101030100',
  郑州: '101180100',
  福州: '101230100',
  厦门: '101230200',
  莆田: '101230400',
  泉州: '101230500',
  漳州: '101230600',
  合肥: '101220100',
  青岛: '101120200',
  济南: '101120100',
  宁波: '101210400',
  东莞: '101281600',
  佛山: '101280800'
});

function formatSalaryPreferenceLabel(minK: number | null, maxK: number | null): string | null {
  if (minK !== null && maxK !== null) {
    return `${minK}K—${maxK}K`;
  }
  if (minK !== null) {
    return `${minK}K以上`;
  }
  if (maxK !== null) {
    return `${maxK}K以下`;
  }
  return null;
}

/**
 * 将用户期望基础月薪映射为 BOSS 原生常见公开薪资档位文案（仅当档位能够完整覆盖用户区间而不截断有效岗位时才匹配原生控件；
 * 跨档区间如 3.5K—7K 不强行套用单一截断档位，交由本地评分精确匹配！）
 */
export function matchCompatibleBossSalaryTierLabel(
  minK: number | null,
  maxK: number | null
): string | null {
  if (minK === null && maxK === null) return null;
  const tiers: Array<{ label: string; low: number; high: number }> = [
    { label: '3K以下', low: 0, high: 3 },
    { label: '3-5K', low: 3, high: 5 },
    { label: '5-10K', low: 5, high: 10 },
    { label: '10-20K', low: 10, high: 20 },
    { label: '20-50K', low: 20, high: 50 },
    { label: '50K以上', low: 50, high: Number.POSITIVE_INFINITY }
  ];
  const low = minK ?? 0;
  const high = maxK ?? Number.POSITIVE_INFINITY;
  const exactOrEnclosing = tiers.find((t) => low >= t.low && high <= t.high);
  return exactOrEnclosing ? exactOrEnclosing.label : null;
}

function primaryEmploymentLabel(types: readonly EmploymentType[]): string | null {
  if (types.length === 0) return null;
  if (types.length === 1) return formatEmploymentTypeLabel(types[0]);
  return types.map(formatEmploymentTypeLabel).join(' / ');
}

/**
 * 根据用户求职偏好生成结构化 BOSS 搜索建议方案：
 * - 严格区分“平台原生可筛选条件”、“仅本地二次评分条件”与“仅本地排除/风险提示条件”
 * - 绝不把排除关键词、关注技能、办公方式塞入 BOSS 搜索框
 * - 多城市策略默认单选当前目标城市，支持用户手动切换下一目标城市，绝不自动批量连搜
 */
export function buildBossSearchCriteria(
  preferences: UserPreferences,
  selection?: SearchPlanSelection
): BossNativeSearchCriteria {
  const allCities = [...preferences.expectedCities];
  const allTargetRoles = [...preferences.targetRoles];

  const safeCityIdx =
    allCities.length > 0
      ? ((selection?.cityIndex ?? 0) % allCities.length + allCities.length) % allCities.length
      : 0;
  const safeRoleIdx =
    allTargetRoles.length > 0
      ? ((selection?.roleIndex ?? 0) % allTargetRoles.length + allTargetRoles.length) %
        allTargetRoles.length
      : 0;

  const queryKeyword = allTargetRoles.length > 0 ? allTargetRoles[safeRoleIdx] : null;
  const activeCity = allCities.length > 0 ? allCities[safeCityIdx] : null;
  const salaryLabel = formatSalaryPreferenceLabel(
    preferences.expectedSalaryMin,
    preferences.expectedSalaryMax
  );
  const employmentLabel = primaryEmploymentLabel(preferences.employmentTypes);
  const experienceLabel = preferences.experienceRequirement ?? null;

  const localOnlyScoringTerms: string[] = [];
  if (preferences.workArrangements.length > 0) {
    localOnlyScoringTerms.push(
      `办公方式：${preferences.workArrangements.map(formatWorkArrangementLabel).join('、')}`
    );
  }
  if (preferences.focusKeywords.length > 0) {
    localOnlyScoringTerms.push(`关注技能：${preferences.focusKeywords.join('、')}`);
  }
  if (
    salaryLabel &&
    !matchCompatibleBossSalaryTierLabel(
      preferences.expectedSalaryMin,
      preferences.expectedSalaryMax
    )
  ) {
    localOnlyScoringTerms.push(`精确月薪区间（${salaryLabel} 跨平台固定档位，由本地引擎精确核分）`);
  }

  const localOnlyExclusionTerms: string[] = [];
  if (preferences.excludedIndustries.length > 0) {
    localOnlyExclusionTerms.push(`排除行业：${preferences.excludedIndustries.join('、')}`);
  }
  if (preferences.excludedKeywords.length > 0) {
    localOnlyExclusionTerms.push(`排除关键词：${preferences.excludedKeywords.join('、')}`);
  }

  const canApplyToBossSearch = Boolean(
    queryKeyword || activeCity || salaryLabel || employmentLabel || experienceLabel
  );

  return {
    queryKeyword,
    activeCity,
    allCities,
    activeCityIndex: safeCityIdx,
    allTargetRoles,
    activeRoleIndex: safeRoleIdx,
    salaryLabel,
    expectedSalaryMin: preferences.expectedSalaryMin,
    expectedSalaryMax: preferences.expectedSalaryMax,
    employmentLabel,
    experienceLabel,
    localOnlyScoringTerms,
    localOnlyExclusionTerms,
    canApplyToBossSearch
  };
}

function setNativeInputValue(inputEl: HTMLInputElement, value: string): void {
  const protoSetter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set;
  if (protoSetter) {
    protoSetter.call(inputEl, value);
  } else {
    inputEl.value = value;
  }
  inputEl.dispatchEvent(new Event('input', { bubbles: true }));
  inputEl.dispatchEvent(new Event('change', { bubbles: true }));
}

function findFirstVisibleElement<T extends HTMLElement>(
  doc: Document,
  selectors: readonly string[]
): T | null {
  for (const sel of selectors) {
    const nodes = doc.querySelectorAll<T>(sel);
    for (const node of Array.from(nodes)) {
      if (node.closest('#jobshield-floating-toolbar-host')) continue;
      if (node.hasAttribute('disabled')) continue;
      return node;
    }
  }
  return null;
}

function tryClickVisibleFilterOption(doc: Document, exactOptionLabel: string): boolean {
  const normalizedTarget = exactOptionLabel.replace(/\s+/g, '').toLowerCase();
  if (!normalizedTarget) return false;

  for (const containerSel of BOSS_FILTER_CONTAINER_SELECTORS) {
    const containers = doc.querySelectorAll<HTMLElement>(containerSel);
    for (const container of Array.from(containers)) {
      const clickableItems = container.querySelectorAll<HTMLElement>('a, li, button, span[role="option"]');
      for (const item of Array.from(clickableItems)) {
        const txt = (item.textContent ?? '').replace(/\s+/g, '').toLowerCase();
        if (txt === normalizedTarget) {
          item.click();
          return true;
        }
      }
    }
  }
  return false;
}

function resolveCityCodeFromPageOrPublicTable(doc: Document, cityName: string): string | null {
  const cleanCity = cityName.replace(/市$/, '').trim();
  if (!cleanCity) return null;

  // 优先从当前页面真实公开导航链接中读取 city 参数
  const cityLinks = doc.querySelectorAll<HTMLAnchorElement>('a[href*="city="]');
  for (const link of Array.from(cityLinks)) {
    const label = (link.textContent ?? '').replace(/市$/, '').trim();
    if (label === cleanCity) {
      const m = /[?&]city=(\d{5,12})/.exec(link.getAttribute('href') ?? '');
      if (m) return m[1];
    }
  }

  return PUBLIC_BOSS_CITY_CODES[cleanCity] ?? null;
}

export function buildPublicBossJobsSearchUrl(
  doc: Document,
  criteria: BossNativeSearchCriteria,
  baseOrigin = 'https://www.zhipin.com'
): string | null {
  if (!criteria.queryKeyword && !criteria.activeCity) {
    return null;
  }
  try {
    const url = new URL('/web/geek/jobs', baseOrigin);
    if (criteria.queryKeyword) {
      url.searchParams.set('query', criteria.queryKeyword);
    }
    if (criteria.activeCity) {
      const cityCode = resolveCityCodeFromPageOrPublicTable(doc, criteria.activeCity);
      if (cityCode) {
        url.searchParams.set('city', cityCode);
      }
    }
    return url.href;
  } catch {
    return null;
  }
}

/**
 * 在用户明确点击“[应用到 BOSS 搜索]”确认后，辅助填写 BOSS 正常可见搜索框与筛选控件并触发原生搜索：
 * - 绝不调用任何私有/内部接口，绝不伪造页面不存在的筛选结果
 * - 页面不存在对应筛选项时如实列入 unmatchedPlatformControls 并在本地评分引擎中生效
 */
export function applyConfirmedBossSearch(
  doc: Document,
  criteria: BossNativeSearchCriteria,
  options?: ApplyBossSearchOptions
): ApplyBossSearchResult {
  if (!criteria.canApplyToBossSearch) {
    return {
      ok: false,
      method: 'no_applicable_controls',
      appliedConditions: [],
      localOnlyNotes: [
        ...criteria.localOnlyScoringTerms,
        ...criteria.localOnlyExclusionTerms
      ],
      unmatchedPlatformControls: [],
      targetUrl: null,
      message: '请先至少配置目标岗位、期望城市、薪资或经验要求后再应用到 BOSS 搜索。'
    };
  }

  const appliedConditions: string[] = [];
  const unmatchedPlatformControls: string[] = [];

  const searchInput = findFirstVisibleElement<HTMLInputElement>(doc, BOSS_SEARCH_INPUT_SELECTORS);
  const searchButton = findFirstVisibleElement<HTMLElement>(doc, BOSS_SEARCH_BUTTON_SELECTORS);

  if (searchInput && criteria.queryKeyword) {
    setNativeInputValue(searchInput, criteria.queryKeyword);
    appliedConditions.push(`搜索词：${criteria.queryKeyword}`);
  } else if (criteria.queryKeyword && !searchInput) {
    unmatchedPlatformControls.push(`当前页面未找到可见搜索框（目标词：${criteria.queryKeyword}）`);
  }

  if (criteria.activeCity) {
    if (tryClickVisibleFilterOption(doc, criteria.activeCity)) {
      appliedConditions.push(`城市筛选：${criteria.activeCity}`);
    } else {
      unmatchedPlatformControls.push(`城市「${criteria.activeCity}」（当前页无直接可见同名筛选项）`);
    }
  }

  if (criteria.experienceLabel) {
    if (tryClickVisibleFilterOption(doc, criteria.experienceLabel)) {
      appliedConditions.push(`经验筛选：${criteria.experienceLabel}`);
    } else {
      unmatchedPlatformControls.push(`经验「${criteria.experienceLabel}」（保持本地评分核对）`);
    }
  }

  if (
    criteria.employmentLabel &&
    !criteria.employmentLabel.includes('/') &&
    tryClickVisibleFilterOption(doc, criteria.employmentLabel)
  ) {
    appliedConditions.push(`求职类型：${criteria.employmentLabel}`);
  } else if (criteria.employmentLabel) {
    unmatchedPlatformControls.push(`工作性质「${criteria.employmentLabel}」（保持本地评分核对）`);
  }

  const compatibleTier = matchCompatibleBossSalaryTierLabel(
    criteria.expectedSalaryMin,
    criteria.expectedSalaryMax
  );
  if (compatibleTier && tryClickVisibleFilterOption(doc, compatibleTier)) {
    appliedConditions.push(`薪资档位：${compatibleTier}`);
  } else if (criteria.salaryLabel) {
    unmatchedPlatformControls.push(`薪资「${criteria.salaryLabel}」（由本地引擎按基础月薪精确评分）`);
  }

  // 1. 当前页面存在可见原生搜索框与搜索按钮 -> 直接触发平台原生搜索按钮
  if (searchInput && searchButton && appliedConditions.length > 0) {
    searchButton.click();
    return {
      ok: true,
      method: 'native_dom_controls',
      appliedConditions,
      localOnlyNotes: [
        ...criteria.localOnlyScoringTerms,
        ...criteria.localOnlyExclusionTerms
      ],
      unmatchedPlatformControls,
      targetUrl: null,
      message: `已向 BOSS 原生搜索应用（${appliedConditions.join(' · ')}），等待平台返回真实岗位后自动分析。`
    };
  }

  // 2. 当前页存在原生筛选项点击生效（即使无搜索关键词变更）
  if (appliedConditions.length > 0 && !searchButton && !options?.allowPublicSearchUrlNavigation) {
    return {
      ok: true,
      method: 'native_dom_controls',
      appliedConditions,
      localOnlyNotes: [
        ...criteria.localOnlyScoringTerms,
        ...criteria.localOnlyExclusionTerms
      ],
      unmatchedPlatformControls,
      targetUrl: null,
      message: `已应用当前页面可见筛选条件（${appliedConditions.join(' · ')}）。`
    };
  }

  // 3. 若用户确认允许跳转 BOSS 标准公开职位搜索页（例如当前在聊天页/首页未渲染完整筛选栏，或切换目标城市）
  const winOrigin =
    doc.defaultView?.location?.hostname?.endsWith('zhipin.com')
      ? doc.defaultView.location.origin
      : 'https://www.zhipin.com';
  const publicSearchUrl = buildPublicBossJobsSearchUrl(doc, criteria, winOrigin);

  if (options?.allowPublicSearchUrlNavigation && publicSearchUrl) {
    const nav =
      options.navigateToUrl ??
      ((url: string) => {
        doc.defaultView?.location?.assign(url);
      });
    nav(publicSearchUrl);
    const urlApplied: string[] = [];
    if (criteria.queryKeyword) urlApplied.push(`搜索词：${criteria.queryKeyword}`);
    if (criteria.activeCity) urlApplied.push(`城市：${criteria.activeCity}`);
    return {
      ok: true,
      method: 'public_search_url',
      appliedConditions: urlApplied.length > 0 ? urlApplied : appliedConditions,
      localOnlyNotes: [
        ...criteria.localOnlyScoringTerms,
        ...criteria.localOnlyExclusionTerms
      ],
      unmatchedPlatformControls,
      targetUrl: publicSearchUrl,
      message: `正在跳转 BOSS 原生职位搜索页（${urlApplied.join(' · ')}），页面加载后将自动识别与评分。`
    };
  }

  return {
    ok: false,
    method: 'no_applicable_controls',
    appliedConditions,
    localOnlyNotes: [
      ...criteria.localOnlyScoringTerms,
      ...criteria.localOnlyExclusionTerms
    ],
    unmatchedPlatformControls,
    targetUrl: publicSearchUrl,
    message:
      '当前页面未检测到可填入的 BOSS 原生搜索框或对应筛选控件；请前往 BOSS「职位搜索」页面后再应用。'
  };
}
