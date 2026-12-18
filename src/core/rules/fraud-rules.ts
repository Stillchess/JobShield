import type {
  EvidenceSeverity,
  NegatedSignal,
  RuleDefinition,
  RuleEvidence
} from '../../types/risk';
import { analyzeMatchContext } from './context-analyzer';

interface FraudPatternRule extends RuleDefinition {
  severity: EvidenceSeverity;
  confidence: number;
  scoreContribution: number;
  patterns: RegExp[];
  explanation: string;
}

export const FRAUD_RULE_DEFINITIONS: FraudPatternRule[] = [
  {
    id: 'FRAUD_FEE_DEPOSIT',
    name: '违规收费/押金/保证金要求',
    category: 'fraud',
    description: '明确要求求职者入职前或入职时缴纳押金、保证金、报名费、工牌服装费等违规费用',
    defaultEnabled: true,
    severity: 'confirmed',
    confidence: 0.95,
    scoreContribution: 90,
    patterns: [
      /(?:需|需要|必须|先|提前|入职前|上岗前|办理入职)?\s*(?:缴纳|交纳|支付|收取|先交|需交|预交|交付|转入|打款)\s*(?:\d+\s*(?:元|块)?)?\s*(?:的)?\s*[^，,。！？!?\n；;]{0,6}(?:押金|保证金|诚意金|入职费|报名费|建档费|保密费|服装费|工服费|工牌费|体检押金|耗材费|培训押金)/g,
      /(?:押金|保证金|报名费|入职费|工服押金|设备押金)\s*(?:为|是|需|仅需|只要|:|：)?\s*[1-9]\d{1,4}\s*(?:元|块)/g
    ],
    explanation: '《劳动合同法》第九条明确禁止用人单位以任何名义向劳动者收取押金、保证金或财物'
  },
  {
    id: 'FRAUD_BRUSHING_ADVANCE',
    name: '刷单垫资/充值返利兼职诈骗',
    category: 'fraud',
    description: '要求垫付资金、刷单做任务、充值返佣、刷销量好评等典型兼职诈骗行为',
    defaultEnabled: true,
    severity: 'confirmed',
    confidence: 0.97,
    scoreContribution: 95,
    patterns: [
      /(?:垫资|垫付本金|先垫付|自备本金|预付本金).{0,14}(?:返还|立返|返佣|佣金|日结|一单一结|刷单|任务)/g,
      /(?:刷单|刷销量|刷信誉|刷好评|代付返佣|充值返利|充值返现|充值做任务|认购返利|买单返佣)/g,
      /(?:做任务|点关注|手工活外发).{0,16}(?:需先充值|先垫付|预交材料押金|垫付货款)/g
    ],
    explanation: '涉及刷单、垫付本金或充值返利，属于极高风险电信网络诈骗模式'
  },
  {
    id: 'FRAUD_TRAINING_LOAN',
    name: '培训贷/强制付费分期诱导',
    category: 'fraud',
    description: '诱导求职者办理贷款、分期付款或自费缴纳高额岗前培训费以换取入职或包就业承诺',
    defaultEnabled: true,
    severity: 'confirmed',
    confidence: 0.94,
    scoreContribution: 90,
    patterns: [
      /(?:培训贷|贷款培训|学费贷款|贷款交学费|助学分期入职)/g,
      /(?:办理|签署|签订|申请).{0,10}(?:分期付款|学费分期|金融分期|培训分期协议)/g,
      /(?:先学后付|岗前实训|付费培训|自费实训).{0,16}(?:分期偿还|从工资扣除学费|缴纳培训费|学费\s*[1-9]\d{3,}\s*元)/g,
      /(?:缴纳|收取|支付)\s*(?:[1-9]\d{2,}\s*元?)?\s*(?:岗前培训费|实训学费|内推保过费)/g
    ],
    explanation: '存在诱导办理分期贷款或自费高额培训的“招转培/培训贷”高危特征'
  },
  {
    id: 'FRAUD_BLACK_GRAY_ILLEGAL',
    name: '跑分洗钱/租售两卡黑灰产诱导',
    category: 'fraud',
    description: '诱导提供个人银行卡、电话卡、收款码代收代付或参与跑分背债违法活动',
    defaultEnabled: true,
    severity: 'confirmed',
    confidence: 0.98,
    scoreContribution: 98,
    patterns: [
      /(?:跑分兼职|银行卡跑分|租借银行卡|收购银行卡|出租收款码|个人卡代收代付|走流水拿佣金|背债兼职|白户背债)/g
    ],
    explanation: '涉及出租出借账户或代收代付跑分，涉嫌帮信罪等严重违法风险'
  },
  {
    id: 'FRAUD_SUSPICIOUS_SELF_PAY',
    name: '疑似变相自费购买设备或考核扣费',
    category: 'fraud',
    description: '要求自行购买指定高价设备/账号或宣称试用不过扣费，需进一步核实',
    defaultEnabled: true,
    severity: 'strong',
    confidence: 0.76,
    scoreContribution: 48,
    patterns: [
      /(?:自行购买指定|自费购买公司指定|指定渠道购买).{0,10}(?:设备|软件|账号|工装|器材)/g,
      /(?:试用期不合格|考核未通过).{0,10}(?:扣除成本|赔偿培训费|自负材料费)/g
    ],
    explanation: '存在要求自费采购指定物品或异常扣费条款，存在变相收费风险'
  },
  {
    id: 'FRAUD_EASY_HIGH_PAY_LURE',
    name: '零门槛高额日结诱导话术',
    category: 'fraud',
    description: '宣传无需经验动动手指日赚数百上千元等反常兼职诱导话术',
    defaultEnabled: true,
    severity: 'moderate',
    confidence: 0.68,
    scoreContribution: 36,
    patterns: [
      /(?:零门槛|无需任何经验|在家动动手指|一部手机即可).{0,14}(?:日赚|日入|日薪|轻松月入)\s*(?:[5-9]\d{2,}|[1-9]\d{3,}|过万)/g,
      /(?:宝妈|学生党|在家兼职).{0,12}(?:一单一结|日结\s*[5-9]\d{2,}|日赚千元)/g
    ],
    explanation: '包含“零门槛一部手机高额日赚”典型引流话术，需警惕兼职诱导陷阱'
  }
];

export interface FraudEvaluationOutput {
  fraudScore: number;
  evidences: RuleEvidence[];
  negatedSignals: NegatedSignal[];
}

export function evaluateFraudRules(
  text: string,
  ignoredRuleIds: ReadonlySet<string>
): FraudEvaluationOutput {
  const evidences: RuleEvidence[] = [];
  const negatedSignals: NegatedSignal[] = [];

  if (!text || !text.trim()) {
    return { fraudScore: 0, evidences, negatedSignals };
  }

  for (const rule of FRAUD_RULE_DEFINITIONS) {
    if (ignoredRuleIds.has(rule.id)) {
      continue;
    }

    let matchedForRule = false;
    for (const rawPattern of rule.patterns) {
      const pattern = new RegExp(rawPattern.source, rawPattern.flags);
      let match: RegExpExecArray | null;

      while ((match = pattern.exec(text)) !== null) {
        const matchedText = match[0];
        const ctx = analyzeMatchContext(text, match.index, matchedText.length);

        if (ctx.negated || ctx.benignContext) {
          negatedSignals.push({
            ruleId: rule.id,
            matchedText,
            contextWindow: ctx.contextWindow,
            reason: ctx.reason ?? '上下文表明无实际违规风险'
          });
          continue;
        }

        evidences.push({
          ruleId: rule.id,
          ruleName: rule.name,
          category: 'fraud',
          severity: rule.severity,
          confidence: rule.confidence,
          scoreContribution: rule.scoreContribution,
          matchedText,
          explanation: rule.explanation
        });
        matchedForRule = true;
        break;
      }

      if (matchedForRule) {
        break;
      }
    }
  }

  const rawScore = evidences.reduce((acc, item) => acc + item.scoreContribution, 0);
  const fraudScore = Math.min(100, rawScore);

  return {
    fraudScore,
    evidences,
    negatedSignals
  };
}
