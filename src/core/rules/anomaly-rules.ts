import type {
  EvaluationInput,
  RuleDefinition,
  RuleEvidence
} from '../../types/risk';

export const ANOMALY_RULE_DEFINITIONS: RuleDefinition[] = [
  {
    id: 'ANOMALY_INCOMPLETE_POSTING',
    name: '岗位关键信息残缺',
    category: 'jobAnomaly',
    description: '职位缺少薪资、地点或职位描述过于简略，信息透明度不足',
    defaultEnabled: true
  },
  {
    id: 'ANOMALY_EXTREME_SALARY_NO_REQ',
    name: '高薪与零门槛要求明显倒挂',
    category: 'jobAnomaly',
    description: '经验学历均不限但标称极高薪资，且缺少具体专业技能要求',
    defaultEnabled: true
  },
  {
    id: 'ANOMALY_SLOGAN_ONLY_DESC',
    name: '职位描述缺乏具体工作职责',
    category: 'jobAnomaly',
    description: '描述以情绪化口号或高薪承诺为主，缺少实际岗位职责与任职要求',
    defaultEnabled: true
  }
];

function parseMaxMonthlySalaryK(salaryText?: string | null): number | null {
  if (!salaryText) return null;
  const kMatch = salaryText.match(/(\d+(?:\.\d+)?)\s*[-~至]\s*(\d+(?:\.\d+)?)\s*[kK千]/);
  if (kMatch) {
    return Number(kMatch[2]);
  }
  const wanMatch = salaryText.match(/(\d+(?:\.\d+)?)\s*[-~至]\s*(\d+(?:\.\d+)?)\s*万/);
  if (wanMatch) {
    return Number(wanMatch[2]) * 10;
  }
  return null;
}

export function evaluateAnomalyRules(
  input: EvaluationInput,
  ignoredRuleIds: ReadonlySet<string>
): { jobAnomalyScore: number; evidences: RuleEvidence[] } {
  const evidences: RuleEvidence[] = [];

  // 聊天招呼消息不适用职位卡片完整度检查
  if (input.identity.contentType === 'chat_message') {
    return { jobAnomalyScore: 0, evidences };
  }

  const trimmedText = (input.text ?? '').trim();

  if (!ignoredRuleIds.has('ANOMALY_INCOMPLETE_POSTING')) {
    const missingParts: string[] = [];
    if (!input.title || !input.title.trim()) missingParts.push('岗位名称');
    if (!input.salaryText || !input.salaryText.trim()) missingParts.push('薪资范围');
    if (input.identity.contentType === 'job_detail' && trimmedText.length < 25) {
      missingParts.push('详细岗位职责');
    }

    if (missingParts.length >= 2 || (input.identity.contentType === 'job_detail' && trimmedText.length > 0 && trimmedText.length < 20)) {
      evidences.push({
        ruleId: 'ANOMALY_INCOMPLETE_POSTING',
        ruleName: '岗位关键信息残缺',
        category: 'jobAnomaly',
        severity: 'weak',
        confidence: 0.65,
        scoreContribution: 28,
        matchedText: missingParts.length > 0 ? `缺失：${missingParts.join('、')}` : trimmedText,
        explanation: '当前岗位展示信息不完整，建议沟通核实具体职责与薪资构成'
      });
    }
  }

  if (!ignoredRuleIds.has('ANOMALY_EXTREME_SALARY_NO_REQ')) {
    const maxK = parseMaxMonthlySalaryK(input.salaryText);
    const expNoLimit = /经验不限|无经验/.test(input.experienceText ?? '') || /经验不限/.test(trimmedText);
    const eduNoLimit = /学历不限|中专|初中/.test(input.educationText ?? '') || /学历不限/.test(trimmedText);
    const hasConcreteTechOrProTerms =
      /(?:架构|算法|开发|工程|医学|法务|审计|量化|芯片|海外销售|大客户|总监|合伙人|博士)/.test(
        `${input.title ?? ''} ${trimmedText}`
      );

    // 注意：绝不因为单纯高薪判异常；仅在“极高薪 + 经验学历双不限 + 无专业门槛”时标记异常提醒
    if (maxK !== null && maxK >= 40 && expNoLimit && eduNoLimit && !hasConcreteTechOrProTerms) {
      evidences.push({
        ruleId: 'ANOMALY_EXTREME_SALARY_NO_REQ',
        ruleName: '高薪与零门槛要求明显倒挂',
        category: 'jobAnomaly',
        severity: 'moderate',
        confidence: 0.72,
        scoreContribution: 42,
        matchedText: `${input.salaryText ?? ''} / 经验学历不限`,
        explanation: '标称高薪但几乎无经验与学历要求，存在虚标薪资引流可能，请核实底薪与考核条件'
      });
    }
  }

  if (!ignoredRuleIds.has('ANOMALY_SLOGAN_ONLY_DESC')) {
    const sloganMatches = trimmedText.match(
      /(?:只要你想赚钱|月入过万不是梦|老板人好不画饼|带你实现财富自由|想赚钱的来|不看学历只看野心)/g
    );
    const hasDutyStructure = /(?:岗位职责|任职要求|工作内容|负责|熟悉|具备)/.test(trimmedText);
    if (sloganMatches && sloganMatches.length >= 1 && !hasDutyStructure) {
      evidences.push({
        ruleId: 'ANOMALY_SLOGAN_ONLY_DESC',
        ruleName: '职位描述缺乏具体工作职责',
        category: 'jobAnomaly',
        severity: 'weak',
        confidence: 0.62,
        scoreContribution: 25,
        matchedText: sloganMatches.join(' / '),
        explanation: '职位介绍侧重口号宣传而缺少具体工作内容说明，建议谨慎核实'
      });
    }
  }

  const jobAnomalyScore = Math.min(
    100,
    evidences.reduce((sum, item) => sum + item.scoreContribution, 0)
  );

  return { jobAnomalyScore, evidences };
}
