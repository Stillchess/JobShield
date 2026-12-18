import type { DimensionWeights, UserPreferences, WorkType } from '../../types/discovery';
import { createEmptyUserPreferences } from '../../core/storage/local-store';

export { createEmptyUserPreferences };

const VALID_WORK_TYPES: ReadonlySet<WorkType> = new Set([
  'full_time',
  'part_time',
  'internship',
  'remote'
]);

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
  const base = createEmptyUserPreferences().weights;
  if (!partial) return base;

  const clamp = (val: unknown, fallback: number): number => {
    if (typeof val !== 'number' || Number.isNaN(val)) return fallback;
    return Math.max(0, Math.min(3, Number(val.toFixed(2))));
  };

  return {
    salary: clamp(partial.salary, base.salary),
    location: clamp(partial.location, base.location),
    roleTitle: clamp(partial.roleTitle, base.roleTitle),
    skills: clamp(partial.skills, base.skills),
    experience: clamp(partial.experience, base.experience),
    workType: clamp(partial.workType, base.workType),
    completeness: clamp(partial.completeness, base.completeness),
    keywords: clamp(partial.keywords, base.keywords)
  };
}

/**
 * 清洗并校验用户偏好配置；用户未填写的字段严格保持 null / 空数组，绝不填入主观默认值
 */
export function sanitizeUserPreferences(
  partial?: Partial<UserPreferences> | null
): UserPreferences {
  const empty = createEmptyUserPreferences();
  if (!partial) return empty;

  const minSal =
    typeof partial.expectedSalaryMin === 'number' && partial.expectedSalaryMin >= 0
      ? partial.expectedSalaryMin
      : null;
  const maxSal =
    typeof partial.expectedSalaryMax === 'number' && partial.expectedSalaryMax >= 0
      ? partial.expectedSalaryMax
      : null;

  const workTypes = Array.isArray(partial.workTypes)
    ? partial.workTypes.filter((w): w is WorkType => VALID_WORK_TYPES.has(w as WorkType))
    : [];

  return {
    expectedSalaryMin: minSal,
    expectedSalaryMax: maxSal !== null && minSal !== null && maxSal < minSal ? minSal : maxSal,
    expectedCities: sanitizeStringList(partial.expectedCities),
    targetRoles: sanitizeStringList(partial.targetRoles),
    workTypes: Array.from(new Set(workTypes)),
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
    prefs.workTypes.length > 0 ||
    prefs.experienceRequirement !== null ||
    prefs.excludedIndustries.length > 0 ||
    prefs.focusKeywords.length > 0 ||
    prefs.excludedKeywords.length > 0
  );
}

export function formatWorkTypeLabel(type: WorkType): string {
  switch (type) {
    case 'full_time':
      return '全职';
    case 'part_time':
      return '兼职';
    case 'internship':
      return '实习';
    case 'remote':
      return '远程/居家';
  }
}
