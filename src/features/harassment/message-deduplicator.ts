export interface SeenMessageRecord {
  messageKey: string | null;
  fingerprint: string;
  normalizedText: string;
  recruiterId: string;
  timestamp: number;
}

export interface DeduplicationCheckResult {
  isExactDuplicate: boolean;
  sameRecruiterRepeatCount: number;
  crossRecruiterRepeatCount: number;
  isNormalFollowUp: boolean;
  normalizedText: string;
}

const NORMAL_WORK_SUPPLEMENT_RE =
  /(?:薪资|底薪|绩效|五险一金|双休|单休|上班时间|工作时间|工作地点|办公地址|地铁|岗位职责|技术栈|面试|简历|年假|补贴|团队)/;

export function normalizeMessageText(raw: string): string {
  return raw
    .trim()
    .toLowerCase()
    .replace(/[\s\u3000]+/g, '')
    .replace(/[，,。！？!?、；;：:“”"‘’'（）()【】\[\]~～·…—\-]/g, '');
}

function hashFingerprint(normalized: string): string {
  // FNV-1a 32-bit deterministic hash for fast local comparison
  let hash = 0x811c9dc5;
  for (let i = 0; i < normalized.length; i++) {
    hash ^= normalized.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  return `${normalized.length}:${(hash >>> 0).toString(16)}`;
}

export class MessageDeduplicator {
  private readonly records: SeenMessageRecord[] = [];
  private readonly windowMs: number;
  private readonly maxRecords: number;

  constructor(options?: { windowMs?: number; maxRecords?: number }) {
    this.windowMs = options?.windowMs ?? 15 * 60 * 1000;
    this.maxRecords = options?.maxRecords ?? 300;
  }

  public checkAndRecord(
    text: string,
    recruiterId: string | null | undefined,
    now: number = Date.now(),
    messageKey: string | null = null
  ): DeduplicationCheckResult {
    this.pruneExpired(now);

    const normalizedText = normalizeMessageText(text);
    if (!normalizedText) {
      return {
        isExactDuplicate: false,
        sameRecruiterRepeatCount: 0,
        crossRecruiterRepeatCount: 0,
        isNormalFollowUp: false,
        normalizedText
      };
    }

    const effectiveRecruiter = recruiterId?.trim() || 'unknown_recruiter';
    const fingerprint = hashFingerprint(normalizedText);
    const cleanKey = messageKey?.trim() || null;

    let sameRecruiterRepeatCount = 0;
    const otherRecruiters = new Set<string>();
    let sameRecruiterHasPreviousDistinctMsg = false;
    let alreadyRecordedSameKey = false;

    for (const rec of this.records) {
      // 同一条 DOM 消息在页面重扫描（MutationObserver / 设置变更重算）时绝不能与自身比对判为重复刷屏
      if (cleanKey && rec.messageKey === cleanKey) {
        alreadyRecordedSameKey = true;
        continue;
      }

      if (rec.fingerprint === fingerprint) {
        if (rec.recruiterId === effectiveRecruiter) {
          sameRecruiterRepeatCount++;
        } else {
          otherRecruiters.add(rec.recruiterId);
        }
      } else if (rec.recruiterId === effectiveRecruiter) {
        sameRecruiterHasPreviousDistinctMsg = true;
      }
    }

    const crossRecruiterRepeatCount = otherRecruiters.size;
    const isExactDuplicate = sameRecruiterRepeatCount >= 1 || crossRecruiterRepeatCount >= 1;

    // 同一招聘者发送非重复的工作细节补充说明，显式标记为正常沟通而非骚扰
    const isNormalFollowUp =
      !isExactDuplicate &&
      sameRecruiterHasPreviousDistinctMsg &&
      NORMAL_WORK_SUPPLEMENT_RE.test(text);

    if (!alreadyRecordedSameKey) {
      this.records.push({
        messageKey: cleanKey,
        fingerprint,
        normalizedText,
        recruiterId: effectiveRecruiter,
        timestamp: now
      });

      if (this.records.length > this.maxRecords) {
        this.records.splice(0, this.records.length - this.maxRecords);
      }
    }

    return {
      isExactDuplicate,
      sameRecruiterRepeatCount,
      crossRecruiterRepeatCount,
      isNormalFollowUp,
      normalizedText
    };
  }

  public getRecentRecords(now: number = Date.now()): ReadonlyArray<SeenMessageRecord> {
    this.pruneExpired(now);
    return this.records;
  }

  public clear(): void {
    this.records.length = 0;
  }

  private pruneExpired(now: number): void {
    const cutoff = now - this.windowMs;
    while (this.records.length > 0 && this.records[0].timestamp < cutoff) {
      this.records.shift();
    }
  }
}
