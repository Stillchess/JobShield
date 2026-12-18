import { normalizeMessageText, type SeenMessageRecord } from './message-deduplicator';

export interface SimilarityMatchResult {
  isHighlySimilarTemplate: boolean;
  maxSimilarity: number;
  matchedTemplateSource: 'cross_recruiter_history' | 'same_recruiter_burst' | 'known_mass_skeleton' | null;
}

/**
 * 标准礼貌寒暄白名单：正常 HR 的简短破冰询问不应被误判为群发骚扰模板
 */
const BENIGN_POLITE_GREETING_RE =
  /^(?:你好|您好|同学你好|哈喽|hi|hello)?(?:请问)?(?:还在看机会吗|考虑新机会吗|方便发份简历吗|可以发份简历看看吗|对我们这个岗位感兴趣吗|可以聊聊吗|方便沟通一下吗)$/i;

/**
 * 常见营销群发骨架（归一化后对比相似度）
 */
const MASS_TEMPLATE_SKELETONS: string[] = [
  '看到你的简历非常优秀我们正在招募城市合伙人线上推广时间自由无需坐班感兴趣回复了解详情',
  '居家办公线上兼职每天两到三小时无需经验手机电脑均可操作有兴趣加我沟通详情',
  '你好我们这边有副业创业合作项目不影响你目前本职工作多劳多得感兴趣留个联系方式'
];

function extractNGrams(normalized: string, n: number): Map<string, number> {
  const grams = new Map<string, number>();
  if (normalized.length < n) {
    if (normalized.length > 0) grams.set(normalized, 1);
    return grams;
  }
  for (let i = 0; i <= normalized.length - n; i++) {
    const gram = normalized.slice(i, i + n);
    grams.set(gram, (grams.get(gram) ?? 0) + 1);
  }
  return grams;
}

function diceFromMaps(gramsA: Map<string, number>, gramsB: Map<string, number>): number {
  let intersection = 0;
  let totalA = 0;
  let totalB = 0;

  for (const count of gramsA.values()) totalA += count;
  for (const count of gramsB.values()) totalB += count;

  for (const [gram, countA] of gramsA.entries()) {
    const countB = gramsB.get(gram);
    if (countB !== undefined) {
      intersection += Math.min(countA, countB);
    }
  }

  if (totalA + totalB === 0) return 0;
  return (2 * intersection) / (totalA + totalB);
}

function computeLcsRatio(a: string, b: string): number {
  const m = a.length;
  const n = b.length;
  if (m === 0 || n === 0) return 0;

  // 滚动数组 O(min(m,n)) 空间计算最长公共子序列（捕捉槽位替换群发模板骨架）
  let prev = new Uint16Array(n + 1);
  let curr = new Uint16Array(n + 1);

  for (let i = 1; i <= m; i++) {
    const charA = a.charCodeAt(i - 1);
    for (let j = 1; j <= n; j++) {
      if (charA === b.charCodeAt(j - 1)) {
        curr[j] = prev[j - 1] + 1;
      } else {
        curr[j] = prev[j] >= curr[j - 1] ? prev[j] : curr[j - 1];
      }
    }
    const tmp = prev;
    prev = curr;
    curr = tmp;
    curr.fill(0);
  }

  const lcsLen = prev[n];
  return (2 * lcsLen) / (m + n);
}

/**
 * 计算两段文本的模板骨架与局部词组综合相似度 (0 ~ 1)
 * 结合有序模板骨架 LCS (65%) 与字符二元组 Dice (35%)，精准识别同义词/城市槽位替换群发模板，同时避免误伤正常同岗位招聘沟通
 */
export function computeTextSimilarity(textA: string, textB: string): number {
  const normA = normalizeMessageText(textA);
  const normB = normalizeMessageText(textB);
  if (!normA || !normB) return 0;
  if (normA === normB) return 1;

  const lenRatio = Math.min(normA.length, normB.length) / Math.max(normA.length, normB.length);
  if (lenRatio < 0.55) {
    return lenRatio * 0.35;
  }

  // 超长职位描述截断保护，保证单次对比常数级毫秒性能
  const sliceA = normA.length > 240 ? normA.slice(0, 240) : normA;
  const sliceB = normB.length > 240 ? normB.slice(0, 240) : normB;

  const bigramDice = diceFromMaps(extractNGrams(sliceA, 2), extractNGrams(sliceB, 2));
  const lcsRatio = computeLcsRatio(sliceA, sliceB);

  return bigramDice * 0.35 + lcsRatio * 0.65;
}

export class SimilarityDetector {
  private readonly threshold: number;
  private readonly minTemplateLength: number;

  constructor(options?: { threshold?: number; minTemplateLength?: number }) {
    this.threshold = options?.threshold ?? 0.62;
    this.minTemplateLength = options?.minTemplateLength ?? 18;
  }

  public detectTemplateSimilarity(
    rawText: string,
    recruiterId: string | null | undefined,
    history: ReadonlyArray<SeenMessageRecord>,
    messageKey: string | null = null
  ): SimilarityMatchResult {
    const normalized = normalizeMessageText(rawText);

    if (
      normalized.length < this.minTemplateLength ||
      BENIGN_POLITE_GREETING_RE.test(normalized)
    ) {
      return {
        isHighlySimilarTemplate: false,
        maxSimilarity: 0,
        matchedTemplateSource: null
      };
    }

    const effectiveRecruiter = recruiterId?.trim() || 'unknown_recruiter';
    const cleanKey = messageKey?.trim() || null;
    let maxSimilarity = 0;
    let source: SimilarityMatchResult['matchedTemplateSource'] = null;

    // 1. 与历史不同招聘者招呼对比（跳过当前消息自身的重扫记录）
    for (const item of history) {
      if (cleanKey && item.messageKey === cleanKey) continue;
      if (item.normalizedText.length < this.minTemplateLength) continue;
      if (item.normalizedText === normalized) continue; // 完全重复由 deduplicator 处理

      const sim = computeTextSimilarity(normalized, item.normalizedText);
      if (item.recruiterId !== effectiveRecruiter && sim >= this.threshold && sim > maxSimilarity) {
        maxSimilarity = sim;
        source = 'cross_recruiter_history';
      } else if (
        item.recruiterId === effectiveRecruiter &&
        sim >= 0.86 &&
        sim > maxSimilarity
      ) {
        // 同一招聘者仅改一两个字重复刷屏
        maxSimilarity = sim;
        source = 'same_recruiter_burst';
      }
    }

    // 2. 与已知典型群发引流骨架对比
    for (const skeleton of MASS_TEMPLATE_SKELETONS) {
      const sim = computeTextSimilarity(normalized, skeleton);
      if (sim >= 0.68 && sim > maxSimilarity) {
        maxSimilarity = sim;
        source = 'known_mass_skeleton';
      }
    }

    return {
      isHighlySimilarTemplate: source !== null,
      maxSimilarity,
      matchedTemplateSource: source
    };
  }
}
