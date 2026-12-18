export type FilterAction = 'BLOCK' | 'COLLAPSE' | 'WARN' | 'PASS';

export type RiskLevel = 'CRITICAL' | 'HIGH' | 'MEDIUM' | 'LOW' | 'NONE';

export type RiskCategory = 'fraud' | 'harassment' | 'jobAnomaly' | 'privacy';

export type ContentType = 'job_card' | 'job_detail' | 'chat_message';

export type IdReliability = 'stable' | 'ephemeral' | 'unknown';

export interface ContentIdentity {
  /** 仅在能够从 DOM 提取到稳定的职位/招聘者/消息标识时非空；禁止将列表下标作为稳定 ID */
  id: string | null;
  /** 仅会话内用于防重复处理的临时键，不跨刷新持久化 */
  sessionKey?: string;
  reliability: IdReliability;
  contentType: ContentType;
  recruiterId?: string | null;
  recruiterName?: string | null;
  companyName?: string | null;
  title?: string | null;
}

export type EvidenceSeverity = 'confirmed' | 'strong' | 'moderate' | 'weak';

export interface RuleEvidence {
  ruleId: string;
  ruleName: string;
  category: RiskCategory;
  severity: EvidenceSeverity;
  /** 规则结合上下文后的置信度 (0 ~ 1) */
  confidence: number;
  /** 对所属独立分类分数的贡献值 (0 ~ 100) */
  scoreContribution: number;
  matchedText: string;
  explanation: string;
}

export interface NegatedSignal {
  ruleId: string;
  matchedText: string;
  contextWindow: string;
  reason: string;
}

/**
 * 四维独立风险评分（严禁直接将四项相加充当诈骗总分）
 */
export interface CategoryScores {
  fraudScore: number;
  harassmentScore: number;
  jobAnomalyScore: number;
  privacyScore: number;
}

export interface RuleDefinition {
  id: string;
  name: string;
  category: RiskCategory;
  description: string;
  defaultEnabled: boolean;
}

export interface EvaluationInput {
  identity: ContentIdentity;
  text: string;
  title?: string | null;
  salaryText?: string | null;
  experienceText?: string | null;
  educationText?: string | null;
  companyName?: string | null;
  locationText?: string | null;
  tags?: string[];
  timestamp?: number;
  /** 页面结构是否能够被适配器可靠识别；若为 false，禁止执行 BLOCK 自动隐藏 */
  domStructureCertain?: boolean;
  /** 是否属于高匹配或高完整度候选岗位；用于存疑但无明确诈骗证据时保护为 WARN/COLLAPSE */
  isHighValueCandidate?: boolean;
}

export interface EvaluationResult {
  action: FilterAction;
  riskLevel: RiskLevel;
  scores: CategoryScores;
  evidences: RuleEvidence[];
  negatedSignals: NegatedSignal[];
  reasons: string[];
  summary: string;
  bypassedBy?: 'paused' | 'whitelist' | 'manually_restored' | 'dom_uncertain' | 'identity_uncertain';
  whitelistSafetyNotice?: string;
}
