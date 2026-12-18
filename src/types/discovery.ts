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
