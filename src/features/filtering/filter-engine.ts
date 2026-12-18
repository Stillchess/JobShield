import type {
  CategoryScores,
  EvaluationInput,
  EvaluationResult,
  FilterAction,
  NegatedSignal,
  RiskLevel,
  RuleEvidence
} from '../../types/risk';
import type { FilterSettings } from '../../types/state';
import { evaluateFraudRules } from '../../core/rules/fraud-rules';
import { evaluateAnomalyRules } from '../../core/rules/anomaly-rules';
import { evaluatePrivacyRules } from '../../core/rules/privacy-rules';
import { SpamDetector } from '../harassment/spam-detector';
import { createDefaultFilterSettings } from './filter-settings';

export const WHITELIST_SAFETY_DISCLAIMER =
  '白名单仅跳过普通过滤规则，不代表该招聘者或岗位已通过安全认证，请仍注意核实财物与个人信息安全。';

export interface EvaluateContextOptions {
  settings?: FilterSettings;
  isWhitelisted?: boolean;
  isManuallyRestored?: boolean;
  recordMessageHistory?: boolean;
}

const ZERO_SCORES: CategoryScores = {
  fraudScore: 0,
  harassmentScore: 0,
  jobAnomalyScore: 0,
  privacyScore: 0
};

export class FilterEngine {
  private readonly spamDetector: SpamDetector;

  constructor(spamDetector?: SpamDetector) {
    this.spamDetector = spamDetector ?? new SpamDetector();
  }

  public evaluate(
    input: EvaluationInput,
    options?: EvaluateContextOptions
  ): EvaluationResult {
    const settings = options?.settings ?? createDefaultFilterSettings();

    // 1. 插件暂停状态：停止一切新的自动拦截操作
    if (!settings.enabled) {
      return {
        action: 'PASS',
        riskLevel: 'NONE',
        scores: { ...ZERO_SCORES },
        evidences: [],
        negatedSignals: [],
        reasons: ['自动拦截已暂停'],
        summary: 'JobShield 自动过滤处于暂停状态',
        bypassedBy: 'paused'
      };
    }

    const ignoredSet = new Set(settings.ignoredRuleIds);
    const combinedText = [input.title, input.text].filter(Boolean).join(' ');

    // 2. 四维独立评分（即使命中白名单或手动恢复也客观计算风险分，避免让用户误以为白名单等于零风险安全认证）
    let fraudScore = 0;
    let harassmentScore = 0;
    let jobAnomalyScore = 0;
    let privacyScore = 0;

    const evidences: RuleEvidence[] = [];
    const negatedSignals: NegatedSignal[] = [];

    if (settings.categories.fraud) {
      const fraudOut = evaluateFraudRules(combinedText, ignoredSet);
      fraudScore = fraudOut.fraudScore;
      evidences.push(...fraudOut.evidences);
      negatedSignals.push(...fraudOut.negatedSignals);
    }

    if (settings.categories.harassment) {
      const spamOut = this.spamDetector.evaluateMessage({
        text: input.text,
        recruiterId: input.identity.recruiterId,
        messageKey: input.identity.id ?? input.identity.sessionKey ?? null,
        timestamp: input.timestamp,
        ignoredRuleIds: ignoredSet,
        // 仅对聊天消息记录时间窗口去重历史，避免普通职位卡片被当成聊天刷屏
        recordHistory:
          options?.recordMessageHistory ?? input.identity.contentType === 'chat_message'
      });
      harassmentScore = spamOut.harassmentScore;
      evidences.push(...spamOut.evidences);
    }

    if (settings.categories.jobAnomaly) {
      const anomalyOut = evaluateAnomalyRules(input, ignoredSet);
      jobAnomalyScore = anomalyOut.jobAnomalyScore;
      evidences.push(...anomalyOut.evidences);
    }

    if (settings.categories.privacy) {
      const privacyOut = evaluatePrivacyRules(combinedText, ignoredSet);
      privacyScore = privacyOut.privacyScore;
      evidences.push(...privacyOut.evidences);
      negatedSignals.push(...privacyOut.negatedSignals);
    }

    const scores: CategoryScores = {
      fraudScore,
      harassmentScore,
      jobAnomalyScore,
      privacyScore
    };

    const objectiveReasons = evidences.map((e) => `${e.ruleName}（命中：“${e.matchedText}”）`);

    // 3. 白名单优先级高于普通过滤规则与恢复状态（PASS 不隐藏），保留风险评分并强制附带非安全认证警示
    if (options?.isWhitelisted) {
      return {
        action: 'PASS',
        riskLevel: evidences.length > 0 ? 'MEDIUM' : 'NONE',
        scores,
        evidences,
        negatedSignals,
        reasons:
          objectiveReasons.length > 0
            ? [WHITELIST_SAFETY_DISCLAIMER, ...objectiveReasons]
            : ['当前招聘方或内容位于用户白名单中'],
        summary: '白名单放行（注意：白名单不代表安全认证）',
        bypassedBy: 'whitelist',
        whitelistSafetyNotice: WHITELIST_SAFETY_DISCLAIMER
      };
    }

    // 4. 用户手动恢复的内容保持正常显示（PASS），但保留客观风险证据供岗位发现模块提示
    if (options?.isManuallyRestored) {
      return {
        action: 'PASS',
        riskLevel: evidences.length > 0 ? 'MEDIUM' : 'NONE',
        scores,
        evidences,
        negatedSignals,
        reasons:
          objectiveReasons.length > 0
            ? [`已由用户手动恢复显示（原风险提示：${objectiveReasons.join('；')}）`]
            : ['用户已手动恢复显示该内容'],
        summary: '已由用户手动恢复显示',
        bypassedBy: 'manually_restored'
      };
    }

    return this.arbitrateBalancedMode(input, settings, scores, evidences, negatedSignals);
  }

  public resetSessionHistory(): void {
    this.spamDetector.resetHistory();
  }

  private arbitrateBalancedMode(
    input: EvaluationInput,
    settings: FilterSettings,
    scores: CategoryScores,
    evidences: RuleEvidence[],
    negatedSignals: NegatedSignal[]
  ): EvaluationResult {
    if (evidences.length === 0) {
      return {
        action: 'PASS',
        riskLevel: 'NONE',
        scores,
        evidences,
        negatedSignals,
        reasons: [],
        summary: '未发现有效风险证据'
      };
    }

    const confirmedFraudEvidences = evidences.filter(
      (e) => e.category === 'fraud' && e.severity === 'confirmed' && e.confidence >= 0.9
    );

    const strongOrModerateEvidences = evidences.filter(
      (e) => e.severity === 'confirmed' || e.severity === 'strong' || e.severity === 'moderate'
    );

    const distinctCategories = new Set(evidences.map((e) => e.category));
    const reasons = evidences.map((e) => `${e.ruleName}（命中：“${e.matchedText}”）`);

    const domStructureCertain = input.domStructureCertain !== false;
    const identityReliable = input.identity.reliability === 'stable';

    // 计算客观风险等级
    let riskLevel: RiskLevel = 'LOW';
    if (confirmedFraudEvidences.length > 0) {
      riskLevel = 'CRITICAL';
    } else if (
      strongOrModerateEvidences.length >= 2 ||
      scores.privacyScore >= 70 ||
      scores.harassmentScore >= 75 ||
      (scores.fraudScore >= 45 && distinctCategories.size >= 2)
    ) {
      riskLevel = 'HIGH';
    } else if (strongOrModerateEvidences.length === 1) {
      riskLevel = 'MEDIUM';
    }

    // 页面结构不确定时安全降级：禁止自动隐藏或折叠，防止误伤无关页面内容
    if (!domStructureCertain) {
      const fallbackAction: FilterAction = settings.showWarnings ? 'WARN' : 'PASS';
      return {
        action: fallbackAction,
        riskLevel,
        scores,
        evidences,
        negatedSignals,
        reasons,
        summary: `检测到风险信号，但当前页面 DOM 结构未完全确认，已安全降级为仅提示：${reasons[0]}`,
        bypassedBy: 'dom_uncertain'
      };
    }

    // 1. BLOCK 判定：仅限命中明确诈骗规则 + 直接证据 + 身份可靠（明确诈骗证据绝对优先于优质岗位保护）
    if (confirmedFraudEvidences.length > 0) {
      if (!identityReliable) {
        // 内容唯一标识无法可靠确认时，不执行自动隐藏，降级为折叠或提醒
        const degraded: FilterAction = settings.autoCollapseHighRisk
          ? 'COLLAPSE'
          : settings.showWarnings
            ? 'WARN'
            : 'PASS';
        return {
          action: degraded,
          riskLevel: 'CRITICAL',
          scores,
          evidences,
          negatedSignals,
          reasons,
          summary: `命中明确高危诈骗规则，因内容唯一标识无法可靠确认，降级为可展开提示：${reasons[0]}`,
          bypassedBy: 'identity_uncertain'
        };
      }

      const blockAction: FilterAction = settings.autoBlockConfirmedScams
        ? 'BLOCK'
        : settings.autoCollapseHighRisk
          ? 'COLLAPSE'
          : settings.showWarnings
            ? 'WARN'
            : 'PASS';

      return {
        action: blockAction,
        riskLevel: 'CRITICAL',
        scores,
        evidences,
        negatedSignals,
        reasons,
        summary: `命中明确招聘诈骗规则：${confirmedFraudEvidences.map((e) => e.ruleName).join('、')}`
      };
    }

    // 2. COLLAPSE 判定：存在多项相互独立的中高风险证据，或高危隐私索取/重度刷屏营销，尚不足以定性为明确诈骗
    const shouldCollapse =
      strongOrModerateEvidences.length >= 2 ||
      (strongOrModerateEvidences.length >= 1 && evidences.length >= 2 && distinctCategories.size >= 2) ||
      scores.privacyScore >= 70 ||
      scores.harassmentScore >= 75;

    if (shouldCollapse) {
      // 优质岗位保护：无明确诈骗证据时，绝不触发 BLOCK，仅使用 COLLAPSE 或 WARN
      const collapseAction: FilterAction = settings.autoCollapseHighRisk
        ? 'COLLAPSE'
        : settings.showWarnings
          ? 'WARN'
          : 'PASS';

      return {
        action: collapseAction,
        riskLevel: riskLevel === 'LOW' ? 'HIGH' : riskLevel,
        scores,
        evidences,
        negatedSignals,
        reasons,
        summary: `存在多项风险信号需进一步核实：${reasons.join('；')}`
      };
    }

    // 3. WARN 判定：单一弱/中等风险证据（如信息残缺、高薪倒挂、轻度营销、站外私聊）
    const warnAction: FilterAction = settings.showWarnings ? 'WARN' : 'PASS';
    return {
      action: warnAction,
      riskLevel,
      scores,
      evidences,
      negatedSignals,
      reasons,
      summary: `风险核实提醒：${reasons[0]}`
    };
  }
}
