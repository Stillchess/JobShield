import type {
  RuleDefinition,
  RuleEvidence
} from '../../types/risk';
import { MessageDeduplicator } from './message-deduplicator';
import { SimilarityDetector } from './similarity-detector';

export const HARASSMENT_RULE_DEFINITIONS: RuleDefinition[] = [
  {
    id: 'HARASS_DUPLICATE_MESSAGE',
    name: '短时间重复刷屏消息',
    category: 'harassment',
    description: '短时间内重复发送完全相同的招呼或跨账号批量复制发送相同话术',
    defaultEnabled: true
  },
  {
    id: 'HARASS_TEMPLATE_GREETING',
    name: '高度相似模板化群发招呼',
    category: 'harassment',
    description: '套用群发引流模板批量发送高度相似招呼（注意：相似消息不单独作为诈骗定性依据）',
    defaultEnabled: true
  },
  {
    id: 'HARASS_IRRELEVANT_MARKETING',
    name: '与求职岗位无关的营销推销',
    category: 'harassment',
    description: '向求职者推销付费课程、付费简历包装、付费内推、代理加盟或创业副业',
    defaultEnabled: true
  },
  {
    id: 'HARASS_TRAFFIC_DIVERSION',
    name: '明显公众号/社群引流推广',
    category: 'harassment',
    description: '引导关注公众号、扫码进福利群、点赞转发或注册第三方平台冲量',
    defaultEnabled: true
  }
];

const IRRELEVANT_MARKETING_RE =
  /(?:简历精修服务|付费简历优化|付费内推|保offer保过班|职业规划付费咨询|代理加盟|招商加盟|零成本创业项目|副业变现训练营|考证培训班)/;

const TRAFFIC_DIVERSION_RE =
  /(?:关注公众号|扫码进群领|回复数字\s*\d\s*领取|注册即可领红包|帮忙点个关注|冲刺粉丝量|直播间助力)/;

export interface SpamEvaluationOutput {
  harassmentScore: number;
  evidences: RuleEvidence[];
  isNormalFollowUp: boolean;
}

export class SpamDetector {
  private readonly deduplicator: MessageDeduplicator;
  private readonly similarityDetector: SimilarityDetector;

  constructor(
    deduplicator?: MessageDeduplicator,
    similarityDetector?: SimilarityDetector
  ) {
    this.deduplicator = deduplicator ?? new MessageDeduplicator();
    this.similarityDetector = similarityDetector ?? new SimilarityDetector();
  }

  public evaluateMessage(params: {
    text: string;
    recruiterId?: string | null;
    messageKey?: string | null;
    timestamp?: number;
    ignoredRuleIds?: ReadonlySet<string>;
    recordHistory?: boolean;
  }): SpamEvaluationOutput {
    const {
      text,
      recruiterId,
      messageKey = null,
      timestamp = Date.now(),
      ignoredRuleIds = new Set<string>(),
      recordHistory = true
    } = params;

    const evidences: RuleEvidence[] = [];
    if (!text || !text.trim()) {
      return { harassmentScore: 0, evidences, isNormalFollowUp: false };
    }

    const historySnapshot = [...this.deduplicator.getRecentRecords(timestamp)];
    const simResult = this.similarityDetector.detectTemplateSimilarity(
      text,
      recruiterId,
      historySnapshot,
      messageKey
    );

    const dedupResult = recordHistory
      ? this.deduplicator.checkAndRecord(text, recruiterId, timestamp, messageKey)
      : {
          isExactDuplicate: false,
          sameRecruiterRepeatCount: 0,
          crossRecruiterRepeatCount: 0,
          isNormalFollowUp: false,
          normalizedText: ''
        };

    // 1. 短时间重复发送
    if (!ignoredRuleIds.has('HARASS_DUPLICATE_MESSAGE') && dedupResult.isExactDuplicate) {
      const isHeavy =
        dedupResult.sameRecruiterRepeatCount >= 2 || dedupResult.crossRecruiterRepeatCount >= 1;
      evidences.push({
        ruleId: 'HARASS_DUPLICATE_MESSAGE',
        ruleName: '短时间重复刷屏消息',
        category: 'harassment',
        severity: isHeavy ? 'strong' : 'moderate',
        confidence: isHeavy ? 0.88 : 0.75,
        scoreContribution: isHeavy ? 52 : 35,
        matchedText: text.slice(0, 36),
        explanation:
          dedupResult.crossRecruiterRepeatCount >= 1
            ? '多个不同账号发送完全一致的批量群发内容'
            : '同一发送者在短时间内重复发送完全相同的消息'
      });
    }

    // 2. 高度相似模板化招呼（如果未触发完全一致重复）
    if (
      !ignoredRuleIds.has('HARASS_TEMPLATE_GREETING') &&
      !dedupResult.isExactDuplicate &&
      simResult.isHighlySimilarTemplate
    ) {
      evidences.push({
        ruleId: 'HARASS_TEMPLATE_GREETING',
        ruleName: '高度相似模板化群发招呼',
        category: 'harassment',
        severity: 'moderate',
        confidence: Number(simResult.maxSimilarity.toFixed(2)),
        scoreContribution: 35,
        matchedText: text.slice(0, 36),
        explanation: `检测到高度相似的群发模板话术（相似度 ${Math.round(simResult.maxSimilarity * 100)}%）；注意模板招呼仅代表营销/群发倾向，不单独作为诈骗证据`
      });
    }

    // 3. 与当前岗位无关的营销内容
    if (!ignoredRuleIds.has('HARASS_IRRELEVANT_MARKETING')) {
      const m = IRRELEVANT_MARKETING_RE.exec(text);
      if (m) {
        evidences.push({
          ruleId: 'HARASS_IRRELEVANT_MARKETING',
          ruleName: '与求职岗位无关的营销推销',
          category: 'harassment',
          severity: 'moderate',
          confidence: 0.82,
          scoreContribution: 45,
          matchedText: m[0],
          explanation: '包含课程推销、付费简历/内推或加盟招商等非招聘营销内容'
        });
      }
    }

    // 4. 明显引流推广
    if (!ignoredRuleIds.has('HARASS_TRAFFIC_DIVERSION')) {
      const m = TRAFFIC_DIVERSION_RE.exec(text);
      if (m) {
        evidences.push({
          ruleId: 'HARASS_TRAFFIC_DIVERSION',
          ruleName: '明显公众号/社群引流推广',
          category: 'harassment',
          severity: 'moderate',
          confidence: 0.84,
          scoreContribution: 45,
          matchedText: m[0],
          explanation: '包含关注公众号、扫码进福利群或注册冲量等明显引流推广行为'
        });
      }
    }

    // 若为同一招聘者正常补充工作信息且无任何营销引流证据，确保 harassmentScore 为 0
    if (dedupResult.isNormalFollowUp && evidences.length === 0) {
      return { harassmentScore: 0, evidences: [], isNormalFollowUp: true };
    }

    const harassmentScore = Math.min(
      100,
      evidences.reduce((sum, item) => sum + item.scoreContribution, 0)
    );

    return {
      harassmentScore,
      evidences,
      isNormalFollowUp: dedupResult.isNormalFollowUp
    };
  }

  public resetHistory(): void {
    this.deduplicator.clear();
  }
}
