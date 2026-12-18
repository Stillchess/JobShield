export interface ContextCheckResult {
  negated: boolean;
  benignContext: boolean;
  contextWindow: string;
  reason?: string;
}

const CLAUSE_BREAK_RE = /[。！？!?\n\r；;]/;
const SUBCLAUSE_BREAK_RE = /[，,。！？!?\n\r；;]/;

/**
 * 前置否定表达：如“不收押金”“无需任何培训费”“拒绝刷单”“零保证金”“谨防诈骗收费”
 */
const PRECEDING_NEGATION_PATTERNS: RegExp[] = [
  /(?:不收|免收|不收取|免除|不扣|不押|无需|不需要|不用|不必|不要求|无须)[^，,。！？!?\n；;]{0,10}$/,
  /(?:无任何|没有任何|绝无|并无|零|0)[^，,。！？!?\n；;]{0,6}$/,
  /(?:绝不|从不|坚决不|一律不|全程不|承诺不)[^，,。！？!?\n；;]{0,10}$/,
  /(?:拒绝|严禁|禁止|杜绝|抵制|打击|防范|谨防|切勿|小心|警惕|反)[^，,。！？!?\n；;]{0,10}$/,
  /(?:^|[，,。！？!?\s；;：:【\[（(])无[^，,。！？!?\n；;]{0,4}$/,
  /(?:^|[，,。！？!?\s；;：:【\[（(])免[^，,。！？!?\n；;]{0,4}$/
];

/**
 * 后置否定表达：如“押金：无”“培训费全免”“保证金一律不收”“收费情况：免费”
 */
const TRAILING_NEGATION_PATTERNS: RegExp[] = [
  /^[：:\s]*(?:无|0元?|零|全免|免收|免费|免除|不收|不需要|无需)/,
  /^[^，,。！？!?\n；;]{0,6}(?:一律不收|分文不收|全免|免费提供|公司承担|企业承担|公司报销)/
];

/**
 * 正常企业岗位业务职责语境（如财务/商务管理客户投标保证金、风控反欺诈岗位职责）
 */
const BENIGN_BUSINESS_DUTY_PATTERNS: RegExp[] = [
  /(?:投标|履约|客户|供应商|经销商|租赁|物业|工程|合同|海关|招投标).{0,8}(?:押金|保证金).{0,10}(?:台账|核算|账务|退还|回收|管理|审核|登记|跟进|清收)/,
  /(?:负责|管理|核对|跟进|处理|登记).{0,10}(?:投标|履约|客户|供应商|租赁).{0,6}(?:押金|保证金)/,
  /(?:反诈骗|反欺诈|反刷单|反作弊|黑灰产治理|风控模型|识别刷单|打击跑分)/
];

function extractSentenceBounds(text: string, start: number, end: number): { clause: string; beforeSub: string; afterSub: string } {
  let clauseStart = start;
  while (clauseStart > 0 && !CLAUSE_BREAK_RE.test(text[clauseStart - 1])) {
    clauseStart--;
  }
  let clauseEnd = end;
  while (clauseEnd < text.length && !CLAUSE_BREAK_RE.test(text[clauseEnd])) {
    clauseEnd++;
  }

  let subStart = start;
  while (subStart > clauseStart && !SUBCLAUSE_BREAK_RE.test(text[subStart - 1])) {
    subStart--;
  }
  let subEnd = end;
  while (subEnd < clauseEnd && !SUBCLAUSE_BREAK_RE.test(text[subEnd])) {
    subEnd++;
  }

  return {
    clause: text.slice(clauseStart, clauseEnd).trim(),
    beforeSub: text.slice(Math.max(subStart, start - 22), start),
    afterSub: text.slice(end, Math.min(subEnd, end + 16))
  };
}

/**
 * 检查命中片段所在上下文是否属于否定承诺（如“不收押金”）或正常企业岗位职责描述
 */
export function analyzeMatchContext(
  fullText: string,
  matchIndex: number,
  matchLength: number
): ContextCheckResult {
  const end = matchIndex + matchLength;
  const { clause, beforeSub, afterSub } = extractSentenceBounds(fullText, matchIndex, end);

  for (const pattern of PRECEDING_NEGATION_PATTERNS) {
    if (pattern.test(beforeSub)) {
      return {
        negated: true,
        benignContext: false,
        contextWindow: clause,
        reason: `检测到前置否定承诺语境：“${clause}”`
      };
    }
  }

  for (const pattern of TRAILING_NEGATION_PATTERNS) {
    if (pattern.test(afterSub)) {
      return {
        negated: true,
        benignContext: false,
        contextWindow: clause,
        reason: `检测到后置否定承诺语境：“${clause}”`
      };
    }
  }

  for (const pattern of BENIGN_BUSINESS_DUTY_PATTERNS) {
    if (pattern.test(clause)) {
      return {
        negated: false,
        benignContext: true,
        contextWindow: clause,
        reason: `属于正常业务岗位职责语境：“${clause}”`
      };
    }
  }

  return {
    negated: false,
    benignContext: false,
    contextWindow: clause
  };
}
