import type {
  CategoryScores,
  ContentType,
  RiskCategory,
  RiskLevel
} from './risk';
import type { SortMode } from './discovery';

export type FilterMode = 'balanced';

export interface FilterSettings {
  /** 自动过滤总开关（暂停后不再执行任何新的拦截隐藏） */
  enabled: boolean;
  filterMode: FilterMode;
  autoBlockConfirmedScams: boolean;
  autoCollapseHighRisk: boolean;
  showWarnings: boolean;
  preserveOriginalContent: boolean;
  allowRestore: boolean;
  localProcessingOnly: boolean;
  categories: Record<RiskCategory, boolean>;
  ignoredRuleIds: string[];
}

export interface TriggeredRuleRecord {
  ruleId: string;
  ruleName: string;
  category: RiskCategory;
  matchedText: string;
}

export interface HiddenRecord {
  /** 仅允许稳定标识持久化，绝不允许不稳定列表下标作为长期记录 ID */
  contentId: string;
  idReliability: 'stable';
  contentType: ContentType;
  titleSummary: string;
  recruiterId: string | null;
  recruiterName: string | null;
  companyName: string | null;
  triggeredRules: TriggeredRuleRecord[];
  action: 'BLOCK' | 'COLLAPSE';
  riskLevel: RiskLevel;
  scores: CategoryScores;
  hiddenAt: number;
  reason: string;
  manuallyRestored: boolean;
  whitelisted: boolean;
}

export interface WhitelistEntry {
  targetId: string;
  targetType: 'recruiter' | 'content';
  label: string;
  addedAt: number;
  /** 固定安全提示元数据：白名单不等于安全认证 */
  disclaimer: string;
}

export interface DiscoveryRuntimeState {
  sortMode: SortMode;
}
