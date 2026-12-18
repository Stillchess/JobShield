import type { RuleDefinition } from '../../types/risk';
import type { FilterSettings } from '../../types/state';
import { FRAUD_RULE_DEFINITIONS } from '../../core/rules/fraud-rules';
import { ANOMALY_RULE_DEFINITIONS } from '../../core/rules/anomaly-rules';
import { PRIVACY_RULE_DEFINITIONS } from '../../core/rules/privacy-rules';
import { HARASSMENT_RULE_DEFINITIONS } from '../harassment/spam-detector';

/**
 * JobShield V1.0 Balanced Mode 默认初始配置
 */
export const DEFAULT_FILTER_SETTINGS: Readonly<FilterSettings> = Object.freeze({
  enabled: true,
  filterMode: 'balanced',
  autoBlockConfirmedScams: true,
  autoCollapseHighRisk: true,
  showWarnings: true,
  preserveOriginalContent: true,
  allowRestore: true,
  localProcessingOnly: true,
  categories: {
    fraud: true,
    harassment: true,
    jobAnomaly: true,
    privacy: true
  },
  ignoredRuleIds: []
});

export function createDefaultFilterSettings(): FilterSettings {
  return {
    ...DEFAULT_FILTER_SETTINGS,
    categories: { ...DEFAULT_FILTER_SETTINGS.categories },
    ignoredRuleIds: [...DEFAULT_FILTER_SETTINGS.ignoredRuleIds]
  };
}

export function sanitizeFilterSettings(partial?: Partial<FilterSettings> | null): FilterSettings {
  const defaults = createDefaultFilterSettings();
  if (!partial) return defaults;

  return {
    enabled: typeof partial.enabled === 'boolean' ? partial.enabled : defaults.enabled,
    filterMode: 'balanced',
    autoBlockConfirmedScams:
      typeof partial.autoBlockConfirmedScams === 'boolean'
        ? partial.autoBlockConfirmedScams
        : defaults.autoBlockConfirmedScams,
    autoCollapseHighRisk:
      typeof partial.autoCollapseHighRisk === 'boolean'
        ? partial.autoCollapseHighRisk
        : defaults.autoCollapseHighRisk,
    showWarnings:
      typeof partial.showWarnings === 'boolean' ? partial.showWarnings : defaults.showWarnings,
    preserveOriginalContent: true,
    allowRestore: true,
    localProcessingOnly: true,
    categories: {
      fraud:
        typeof partial.categories?.fraud === 'boolean'
          ? partial.categories.fraud
          : defaults.categories.fraud,
      harassment:
        typeof partial.categories?.harassment === 'boolean'
          ? partial.categories.harassment
          : defaults.categories.harassment,
      jobAnomaly:
        typeof partial.categories?.jobAnomaly === 'boolean'
          ? partial.categories.jobAnomaly
          : defaults.categories.jobAnomaly,
      privacy:
        typeof partial.categories?.privacy === 'boolean'
          ? partial.categories.privacy
          : defaults.categories.privacy
    },
    ignoredRuleIds: Array.isArray(partial.ignoredRuleIds)
      ? Array.from(new Set(partial.ignoredRuleIds.filter((id): id is string => typeof id === 'string')))
      : []
  };
}

export function getAllRuleDefinitions(): RuleDefinition[] {
  return [
    ...FRAUD_RULE_DEFINITIONS.map(({ id, name, category, description, defaultEnabled }) => ({
      id,
      name,
      category,
      description,
      defaultEnabled
    })),
    ...HARASSMENT_RULE_DEFINITIONS,
    ...ANOMALY_RULE_DEFINITIONS,
    ...PRIVACY_RULE_DEFINITIONS
  ];
}
