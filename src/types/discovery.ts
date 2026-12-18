import type { ContentIdentity, FilterAction, RiskLevel } from './risk';

/** @deprecated V1 旧版互斥工作性质枚举，仅用于读取旧本地数据并迁移 */
export type WorkType = 'full_time' | 'part_time' | 'internship' | 'remote';

/** 用工性质：全职 / 兼职 / 实习 */
export type EmploymentType = 'full_time' | 'part_time' | 'internship';

/** 办公方式：现场 / 远程 / 混合（与用工性质是两个独立维度，可同时表达“远程全职”） */
export type WorkArrangement = 'onsite' | 'remote' | 'hybrid';

export const USER_PREFERENCES_SCHEMA_VERSION = 2;

export type SortMode =
  | 'platform_default'
  | 'match_first'
  | 'salary_first'
  | 'quality_first'
  | 'low_risk_first';

export interface DimensionWeights {
  salary: number;
  location: number;
  roleTitle: number;
  skills: number;
  experience: number;
  /** 用工性质权重（沿用 V1 键名以兼容旧数据） */
  workType: number;
  workArrangement: number;
  completeness: number;
  keywords: number;
}

export interface UserPreferences {
  schemaVersion: number;
  /** 期望月薪下限（单位 K/月），未填写必须为 null，严禁擅自假设 */
  expectedSalaryMin: number | null;
  /** 期望月薪上限（单位 K/月），未填写必须为 null */
  expectedSalaryMax: number | null;
  expectedCities: string[];
  targetRoles: string[];
  employmentTypes: EmploymentType[];
  workArrangements: WorkArrangement[];
  /** 期望工作经验标签，例如 '应届' | '1-3年' | '3-5年' | '5-10年' | '不限' */
  experienceRequirement: string | null;
  excludedIndustries: string[];
  focusKeywords: string[];
  excludedKeywords: string[];
  weights: DimensionWeights;
}

export type SalaryParseStatus =
  | 'parsed_month'
  | 'parsed_day'
  | 'parsed_hour'
  | 'font_obfuscated'
  | 'unparseable'
  | 'missing';

export interface ParsedSalary {
  minK: number;
  maxK: number;
  months: number;
  unit: 'month_k' | 'day' | 'hour' | 'unknown';
  raw: string;
}

/**
 * 严格来自当前已加载真实页面 DOM 的候选岗位，缺失字段保持 null，禁止自动脑补
 */
export interface JobCandidate {
  identity: ContentIdentity;
  title: string | null;
  salaryText: string | null;
  parsedSalary: ParsedSalary | null;
  /** 薪资解析状态：精确区分基础月薪、日薪、时薪、特殊字体掩码、无法解析（如面议）与缺失 */
  salaryStatus?: SalaryParseStatus;
  city: string | null;
  experienceText: string | null;
  educationText: string | null;
  /** 仅当页面明确标注时才提取，否则为 null */
  employmentType: EmploymentType | null;
  workArrangement: WorkArrangement | null;
  companyName: string | null;
  industry: string | null;
  companyScale: string | null;
  skills: string[];
  description: string | null;
  recruiterName: string | null;
  recruiterTitle: string | null;
  /** 从当前卡片正常可见链接提取的真实 BOSS 职位详情 URL（无真实链接时为 null，绝不伪造） */
  detailUrl?: string | null;
  /** 仅基于原生招聘字段生成的内容摘要，用于增量扫描跳过未变化节点 */
  contentDigest?: string;
  originalOrder: number;
  missingFields: string[];
}

export interface JobQualityAssessment {
  jobQualityScore: number;
  completenessRatio: number;
  presentFields: string[];
  missingFields: string[];
  strengths: string[];
  weaknesses: string[];
}

export interface DimensionScoreDetail {
  dimension: keyof DimensionWeights;
  label: string;
  /** 用户是否主动配置了该项偏好 */
  configured: boolean;
  /** 当前页面可见数据中是否包含该字段 */
  dataAvailable: boolean;
  score: number | null;
  reason: string;
}

/**
 * 三分离评估结果：jobMatchScore / jobQualityScore / jobRiskScore 严格独立
 */
export interface JobDiscoveryAssessment {
  candidate: JobCandidate;
  /** 用户未配置任何偏好时为 null，绝不捏造默认匹配分 */
  jobMatchScore: number | null;
  salaryMatchScore: number | null;
  jobQualityScore: number;
  jobRiskScore: number;
  riskAction: FilterAction;
  riskLevel: RiskLevel;
  hasConfiguredPreferences: boolean;
  excludedHit: string | null;
  dimensionDetails: DimensionScoreDetail[];
  matchReasons: string[];
  /** 对不符合偏好条件的维度给出简明原因说明 */
  mismatchReasons: string[];
  recommendationReasons: string[];
  riskWarnings: string[];
  qualityAssessment: JobQualityAssessment;
}

export type DiscoveryLifecycleStatus =
  | 'idle'
  | 'waiting-dom'
  | 'scanning'
  | 'ready'
  | 'partial'
  | 'empty'
  | 'unsupported'
  | 'error';

export type DiscoveredJobStatus =
  | 'new'
  | 'analyzed'
  | 'saved'
  | 'viewed'
  | 'contacted'
  | 'unavailable';

export type DiscoveryCategoryFilter =
  | 'all'
  | 'high_match'
  | 'mid_low_match'
  | 'risk'
  | 'incomplete'
  | 'new_only';

/**
 * 发现中心单条真实岗位记录（可跨消息通道安全序列化；原生 DOM 引用由页面运行时独立维护）
 */
export interface DiscoveredJobRecord {
  id: string;
  source: 'boss';
  title: string;
  salary: string;
  company: string;
  location: string;
  matchScore: number | null;
  qualityScore: number;
  riskScore: number;
  reasons: string[];
  mismatchReasons: string[];
  warnings: string[];
  detailUrl: string | null;
  pageRoute: string;
  discoveredAt: number;
  lastSeenAt: number;
  status: DiscoveredJobStatus;
  /** 当前页面 DOM 中是否仍存在对应的存活原生岗位卡片 */
  hasLiveElement: boolean;
  /** 是否在当前可见列表中展示 */
  isVisible: boolean;
  assessment: JobDiscoveryAssessment;
}

export interface DiscoveryPageSnapshot {
  lifecycle: DiscoveryLifecycleStatus;
  route: string;
  pageSupported: boolean;
  unsupportedReason: string | null;
  errorMessage: string | null;
  totalCount: number;
  highMatchCount: number;
  riskCount: number;
  newCount: number;
  incompleteCount: number;
  lastUpdatedAt: number | null;
  jobs: DiscoveredJobRecord[];
}

export interface BossNativeSearchCriteria {
  /** BOSS 原生搜索框关键词（来自目标岗位，绝不混入排除词或杂乱办公方式） */
  queryKeyword: string | null;
  /** 当前选定的单个目标城市 */
  activeCity: string | null;
  /** 用户配置的全部候选期望城市，支持一键切换下一目标城市 */
  allCities: string[];
  activeCityIndex: number;
  /** 用户配置的全部目标岗位，支持多岗位切换 */
  allTargetRoles: string[];
  activeRoleIndex: number;
  /** BOSS 原生可映射薪资描述与区间 */
  salaryLabel: string | null;
  expectedSalaryMin: number | null;
  expectedSalaryMax: number | null;
  /** BOSS 原生可筛工作性质与经验要求 */
  employmentLabel: string | null;
  experienceLabel: string | null;
  /** 仅本地二次评分维度（明确告知用户不会强塞进 BOSS 搜索框） */
  localOnlyScoringTerms: string[];
  /** 仅本地排除与风险提示维度 */
  localOnlyExclusionTerms: string[];
  /** 是否至少包含一项可应用到 BOSS 原生搜索的条件 */
  canApplyToBossSearch: boolean;
}
