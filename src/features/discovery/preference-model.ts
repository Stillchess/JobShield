import type {
  DimensionWeights,
  EmploymentType,
  UserPreferences,
  WorkArrangement,
  WorkType
} from '../../types/discovery';
import { USER_PREFERENCES_SCHEMA_VERSION } from '../../types/discovery';

const VALID_EMPLOYMENT_TYPES: ReadonlySet<EmploymentType> = new Set<EmploymentType>([
  'full_time',
  'part_time',
  'internship'
]);

const VALID_WORK_ARRANGEMENTS: ReadonlySet<WorkArrangement> = new Set<WorkArrangement>([
  'onsite',
  'remote',
  'hybrid'
]);

/**
 * 经过测试的内部默认权重（普通用户界面不暴露权重配置）
 */
export const DEFAULT_DIMENSION_WEIGHTS: Readonly<DimensionWeights> = Object.freeze({
  salary: 1.0,
  location: 1.0,
  roleTitle: 1.2,
  skills: 1.0,
  experience: 0.9,
  workType: 0.8,
  workArrangement: 0.8,
  completeness: 0.7,
  keywords: 1.1
});

/**
 * 用户偏好输入（兼容 V1 旧数据：允许包含已废弃的 workTypes 字段，权重允许部分缺失）
 */
export type UserPreferencesInput = Partial<
  Omit<UserPreferences, 'weights' | 'schemaVersion'>
> & {
  schemaVersion?: number;
  weights?: Partial<DimensionWeights>;
  /** @deprecated V1 字段，读取时迁移为 employmentTypes + workArrangements */
  workTypes?: WorkType[];
};

export function createEmptyUserPreferences(): UserPreferences {
  // 严格遵循规范：用户没有填写某项偏好时保持空/null，绝不擅自假设用户期望薪资或城市
  return {
    schemaVersion: USER_PREFERENCES_SCHEMA_VERSION,
    expectedSalaryMin: null,
    expectedSalaryMax: null,
    expectedCities: [],
    targetRoles: [],
    employmentTypes: [],
    workArrangements: [],
    experienceRequirement: null,
    excludedIndustries: [],
    focusKeywords: [],
    excludedKeywords: [],
    weights: { ...DEFAULT_DIMENSION_WEIGHTS }
  };
}

export function sanitizeStringList(input: unknown): string[] {
  if (!Array.isArray(input)) return [];
  return Array.from(
    new Set(
      input
        .filter((v): v is string => typeof v === 'string')
        .map((v) => v.trim())
        .filter(Boolean)
    )
  );
}

export function sanitizeWeights(partial?: Partial<DimensionWeights> | null): DimensionWeights {
  const base: DimensionWeights = { ...DEFAULT_DIMENSION_WEIGHTS };
  if (!partial || typeof partial !== 'object') return base;

  const clamp = (val: unknown, fallback: number): number => {
    if (typeof val !== 'number' || !Number.isFinite(val)) return fallback;
    return Math.max(0, Math.min(3, Number(val.toFixed(2))));
  };

  return {
    salary: clamp(partial.salary, base.salary),
    location: clamp(partial.location, base.location),
    roleTitle: clamp(partial.roleTitle, base.roleTitle),
    skills: clamp(partial.skills, base.skills),
    experience: clamp(partial.experience, base.experience),
    workType: clamp(partial.workType, base.workType),
    workArrangement: clamp(partial.workArrangement, base.workArrangement),
    completeness: clamp(partial.completeness, base.completeness),
    keywords: clamp(partial.keywords, base.keywords)
  };
}

function sanitizeSalaryValue(val: unknown): number | null {
  if (typeof val !== 'number' || !Number.isFinite(val) || val < 0) return null;
  return val;
}

function pickEnumList<T extends string>(input: unknown, valid: ReadonlySet<T>): T[] {
  if (!Array.isArray(input)) return [];
  return Array.from(new Set(input.filter((v): v is T => typeof v === 'string' && valid.has(v as T))));
}

/**
 * 将 V1 互斥 workTypes 迁移到独立的 employmentTypes / workArrangements 维度（不丢弃用户旧配置）
 */
export function migrateLegacyWorkTypes(legacy: unknown): {
  employmentTypes: EmploymentType[];
  workArrangements: WorkArrangement[];
} {
  const employmentTypes: EmploymentType[] = [];
  const workArrangements: WorkArrangement[] = [];
  if (!Array.isArray(legacy)) return { employmentTypes, workArrangements };

  for (const item of legacy) {
    if (item === 'full_time' || item === 'part_time' || item === 'internship') {
      if (!employmentTypes.includes(item)) employmentTypes.push(item);
    } else if (item === 'remote') {
      if (!workArrangements.includes('remote')) workArrangements.push('remote');
    }
  }
  return { employmentTypes, workArrangements };
}

/**
 * 清洗并校验用户偏好配置；用户未填写的字段严格保持 null / 空数组，绝不填入主观默认值。
 * 兼容 V1 旧存储结构（缺失字段、workTypes 旧字段、权重缺项），不会丢弃旧配置。
 */
export function sanitizeUserPreferences(partial?: UserPreferencesInput | null): UserPreferences {
  const empty = createEmptyUserPreferences();
  if (!partial || typeof partial !== 'object') return empty;

  const minSal = sanitizeSalaryValue(partial.expectedSalaryMin);
  const maxSalRaw = sanitizeSalaryValue(partial.expectedSalaryMax);
  const maxSal = maxSalRaw !== null && minSal !== null && maxSalRaw < minSal ? minSal : maxSalRaw;

  const hasNewEmployment = Array.isArray(partial.employmentTypes);
  const hasNewArrangement = Array.isArray(partial.workArrangements);
  const legacy = migrateLegacyWorkTypes(partial.workTypes);

  const employmentTypes = hasNewEmployment
    ? pickEnumList(partial.employmentTypes, VALID_EMPLOYMENT_TYPES)
    : legacy.employmentTypes;
  const workArrangements = hasNewArrangement
    ? pickEnumList(partial.workArrangements, VALID_WORK_ARRANGEMENTS)
    : legacy.workArrangements;

  return {
    schemaVersion: USER_PREFERENCES_SCHEMA_VERSION,
    expectedSalaryMin: minSal,
    expectedSalaryMax: maxSal,
    expectedCities: sanitizeStringList(partial.expectedCities),
    targetRoles: sanitizeStringList(partial.targetRoles),
    employmentTypes,
    workArrangements,
    experienceRequirement:
      typeof partial.experienceRequirement === 'string' && partial.experienceRequirement.trim()
        ? partial.experienceRequirement.trim()
        : null,
    excludedIndustries: sanitizeStringList(partial.excludedIndustries),
    focusKeywords: sanitizeStringList(partial.focusKeywords),
    excludedKeywords: sanitizeStringList(partial.excludedKeywords),
    weights: sanitizeWeights(partial.weights)
  };
}

/**
 * 判断用户是否已至少填写了一项主动求职偏好
 */
export function hasConfiguredUserPreferences(prefs: UserPreferences): boolean {
  return (
    prefs.expectedSalaryMin !== null ||
    prefs.expectedSalaryMax !== null ||
    prefs.expectedCities.length > 0 ||
    prefs.targetRoles.length > 0 ||
    prefs.employmentTypes.length > 0 ||
    prefs.workArrangements.length > 0 ||
    prefs.experienceRequirement !== null ||
    prefs.excludedIndustries.length > 0 ||
    prefs.focusKeywords.length > 0 ||
    prefs.excludedKeywords.length > 0
  );
}

/**
 * 用于“保存后重新读取校验”的稳定序列化
 */
export function serializePreferencesForCompare(prefs: UserPreferences): string {
  const normalized = sanitizeUserPreferences(prefs);
  return JSON.stringify(normalized);
}

export function formatEmploymentTypeLabel(type: EmploymentType): string {
  switch (type) {
    case 'full_time':
      return '全职';
    case 'part_time':
      return '兼职';
    case 'internship':
      return '实习';
  }
}

export function formatWorkArrangementLabel(type: WorkArrangement): string {
  switch (type) {
    case 'onsite':
      return '现场办公';
    case 'remote':
      return '远程/居家';
    case 'hybrid':
      return '混合办公';
  }
}
