import type {
  NegatedSignal,
  RuleDefinition,
  RuleEvidence
} from '../../types/risk';
import { analyzeMatchContext } from './context-analyzer';

export const PRIVACY_RULE_DEFINITIONS: RuleDefinition[] = [
  {
    id: 'PRIVACY_SENSITIVE_CREDENTIALS',
    name: '提前索要敏感证件密码或信用截图',
    category: 'privacy',
    description: '未正式入职即索要银行卡密码、短信验证码、手持身份证照或借贷额度截图',
    defaultEnabled: true
  },
  {
    id: 'PRIVACY_HIGH_RISK_EXTERNAL_APP',
    name: '诱导下载不明软件或加密通讯工具',
    category: 'privacy',
    description: '要求点击不明链接安装安装包或转移至小众加密聊天软件沟通任务',
    defaultEnabled: true
  },
  {
    id: 'PRIVACY_OFF_PLATFORM_CONTACT',
    name: '引导转向站外私聊沟通',
    category: 'privacy',
    description: '引导添加个人社交账号或群聊沟通（站外沟通本身不等同于诈骗，仅作安全提醒）',
    defaultEnabled: true
  }
];

export function evaluatePrivacyRules(
  text: string,
  ignoredRuleIds: ReadonlySet<string>
): { privacyScore: number; evidences: RuleEvidence[]; negatedSignals: NegatedSignal[] } {
  const evidences: RuleEvidence[] = [];
  const negatedSignals: NegatedSignal[] = [];

  if (!text || !text.trim()) {
    return { privacyScore: 0, evidences, negatedSignals };
  }

  if (!ignoredRuleIds.has('PRIVACY_SENSITIVE_CREDENTIALS')) {
    const credRe =
      /(?:银行卡密码|支付密码|短信验证码|手持身份证照片?|花呗额度截图|借呗额度截图|微粒贷截图|屏幕共享验证)/g;
    let m: RegExpExecArray | null;
    while ((m = credRe.exec(text)) !== null) {
      const ctx = analyzeMatchContext(text, m.index, m[0].length);
      if (ctx.negated || ctx.benignContext) {
        negatedSignals.push({
          ruleId: 'PRIVACY_SENSITIVE_CREDENTIALS',
          matchedText: m[0],
          contextWindow: ctx.contextWindow,
          reason: ctx.reason ?? '上下文为安全提示语境'
        });
        continue;
      }
      evidences.push({
        ruleId: 'PRIVACY_SENSITIVE_CREDENTIALS',
        ruleName: '提前索要敏感证件密码或信用截图',
        category: 'privacy',
        severity: 'strong',
        confidence: 0.9,
        scoreContribution: 70,
        matchedText: m[0],
        explanation: '正规企业招聘绝不会索要密码、验证码、网贷额度截图或开启屏幕共享'
      });
      break;
    }
  }

  if (!ignoredRuleIds.has('PRIVACY_HIGH_RISK_EXTERNAL_APP')) {
    const extAppRe =
      /(?:下载指定\s*APP|点击链接下载安装|安装内部会议软件|加(?:纸飞机|Telegram|TG|蝙蝠|事密达|连信)号?)/gi;
    let m: RegExpExecArray | null;
    while ((m = extAppRe.exec(text)) !== null) {
      const ctx = analyzeMatchContext(text, m.index, m[0].length);
      if (ctx.negated || ctx.benignContext) {
        negatedSignals.push({
          ruleId: 'PRIVACY_HIGH_RISK_EXTERNAL_APP',
          matchedText: m[0],
          contextWindow: ctx.contextWindow,
          reason: ctx.reason ?? '否定或防诈提示语境'
        });
        continue;
      }
      evidences.push({
        ruleId: 'PRIVACY_HIGH_RISK_EXTERNAL_APP',
        ruleName: '诱导下载不明软件或加密通讯工具',
        category: 'privacy',
        severity: 'strong',
        confidence: 0.85,
        scoreContribution: 58,
        matchedText: m[0],
        explanation: '诱导安装非官方应用或转移至加密通讯软件是高发引流风险信号'
      });
      break;
    }
  }

  // 站外普通联系方式（如加微信/QQ群）绝不能单独定性为诈骗，仅产生低分隐私提醒
  if (!ignoredRuleIds.has('PRIVACY_OFF_PLATFORM_CONTACT')) {
    const offPlatformRe = /(?:加(?:我)?(?:微信|薇信|威信|V信|QQ群|企微)|微信号?\s*[:：]?\s*[a-zA-Z0-9_-]{5,})/gi;
    const m = offPlatformRe.exec(text);
    if (m) {
      const ctx = analyzeMatchContext(text, m.index, m[0].length);
      if (!ctx.negated && !ctx.benignContext) {
        evidences.push({
          ruleId: 'PRIVACY_OFF_PLATFORM_CONTACT',
          ruleName: '引导转向站外私聊沟通',
          category: 'privacy',
          severity: 'weak',
          confidence: 0.55,
          scoreContribution: 20,
          matchedText: m[0],
          explanation: '对方引导转向站外沟通；站外沟通本身不等同于诈骗，但脱离平台后请注意保护隐私与资金安全'
        });
      }
    }
  }

  const privacyScore = Math.min(
    100,
    evidences.reduce((sum, item) => sum + item.scoreContribution, 0)
  );

  return { privacyScore, evidences, negatedSignals };
}
