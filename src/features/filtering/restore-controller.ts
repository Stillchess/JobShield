import type { ContentIdentity, EvaluationResult } from '../../types/risk';
import type { HiddenRecord } from '../../types/state';
import { isPersistableIdentity } from '../../core/dom/identity-extractor';
import { LocalStore } from '../../core/storage/local-store';
import { HideController } from './hide-controller';
import { WhitelistManager } from './whitelist';

const MAX_PERSISTED_RECORDS = 200;

/**
 * 隐藏记录生命周期与恢复控制器：
 * - 统一记录稳定标识的隐藏/折叠内容（严禁将不稳定列表下标写入长期持久化记录）
 * - 会话内临时内容单独保存在内存态，确保当前页面始终可找回与恢复
 * - 支持单条恢复、批量恢复选定内容、白名单联动恢复
 */
export class RestoreController {
  private readonly store: LocalStore;
  private readonly hideController: HideController;
  private readonly whitelistManager: WhitelistManager;

  /** 会话内无稳定平台 ID 项的临时隐藏记录（不跨页面持久化，避免不稳定索引污染长期存储） */
  private readonly ephemeralSessionRecords = new Map<string, HiddenRecord>();
  private readonly ephemeralRestoredKeys = new Set<string>();

  constructor(
    store: LocalStore,
    hideController: HideController,
    whitelistManager: WhitelistManager
  ) {
    this.store = store;
    this.hideController = hideController;
    this.whitelistManager = whitelistManager;
  }

  public async recordHiddenItem(
    identity: ContentIdentity,
    result: EvaluationResult,
    now: number = Date.now()
  ): Promise<HiddenRecord | null> {
    if (result.action !== 'BLOCK' && result.action !== 'COLLAPSE') {
      return null;
    }

    const titleSummary =
      identity.title?.trim() ||
      (identity.companyName ? `${identity.companyName} 招聘信息` : '未命名招聘内容');

    const triggeredRules = result.evidences.map((ev) => ({
      ruleId: ev.ruleId,
      ruleName: ev.ruleName,
      category: ev.category,
      matchedText: ev.matchedText
    }));

    // 1. 具有可靠稳定 ID 的内容：写入本地持久化隐藏记录
    if (isPersistableIdentity(identity)) {
      const current = this.store.getHiddenRecords();
      const existingIdx = current.findIndex((r) => r.contentId === identity.id);

      if (existingIdx >= 0 && current[existingIdx].manuallyRestored) {
        return current[existingIdx];
      }

      const record: HiddenRecord = {
        contentId: identity.id,
        idReliability: 'stable',
        contentType: identity.contentType,
        titleSummary,
        recruiterId: identity.recruiterId ?? null,
        recruiterName: identity.recruiterName ?? null,
        companyName: identity.companyName ?? null,
        triggeredRules,
        action: result.action,
        riskLevel: result.riskLevel,
        scores: { ...result.scores },
        hiddenAt: existingIdx >= 0 ? current[existingIdx].hiddenAt : now,
        reason: result.reasons.join('；') || result.summary,
        manuallyRestored: false,
        whitelisted: false
      };

      const next = [...current];
      if (existingIdx >= 0) {
        next[existingIdx] = record;
      } else {
        next.unshift(record);
      }

      if (next.length > MAX_PERSISTED_RECORDS) {
        next.length = MAX_PERSISTED_RECORDS;
      }

      await this.store.setHiddenRecords(next);
      return record;
    }

    // 2. 无法可靠确认长期唯一 ID 的内容：仅保存在当前会话内存，绝不写入长期存储，但确保当前页用户随时可找回
    if (identity.sessionKey) {
      const sessionRec: HiddenRecord = {
        contentId: identity.sessionKey,
        idReliability: 'stable',
        contentType: identity.contentType,
        titleSummary: `${titleSummary}（当前页临时会话项）`,
        recruiterId: identity.recruiterId ?? null,
        recruiterName: identity.recruiterName ?? null,
        companyName: identity.companyName ?? null,
        triggeredRules,
        action: result.action,
        riskLevel: result.riskLevel,
        scores: { ...result.scores },
        hiddenAt: now,
        reason: result.reasons.join('；') || result.summary,
        manuallyRestored: false,
        whitelisted: false
      };
      this.ephemeralSessionRecords.set(identity.sessionKey, sessionRec);
      return sessionRec;
    }

    return null;
  }

  public isManuallyRestored(identity: ContentIdentity): boolean {
    if (isPersistableIdentity(identity)) {
      const rec = this.store.getHiddenRecords().find((r) => r.contentId === identity.id);
      if (rec?.manuallyRestored) return true;
    }
    if (identity.sessionKey && this.ephemeralRestoredKeys.has(identity.sessionKey)) {
      return true;
    }
    return false;
  }

  /**
   * 恢复单条隐藏/折叠内容
   */
  public async restoreSingle(contentId: string): Promise<boolean> {
    const count = await this.restoreBatch([contentId]);
    return count > 0;
  }

  /**
   * 批量恢复用户选定的多条隐藏/折叠内容
   */
  public async restoreBatch(contentIds: string[]): Promise<number> {
    if (!contentIds.length) return 0;
    const targetSet = new Set(contentIds);
    let restoredCount = 0;

    // 1. 更新持久化记录中的手动恢复状态
    const persisted = this.store.getHiddenRecords();
    let storeModified = false;
    const updatedPersisted = persisted.map((rec) => {
      if (targetSet.has(rec.contentId) && !rec.manuallyRestored) {
        storeModified = true;
        restoredCount++;
        return { ...rec, manuallyRestored: true };
      }
      return rec;
    });

    if (storeModified) {
      await this.store.setHiddenRecords(updatedPersisted);
    }

    // 2. 更新会话内临时记录
    for (const id of targetSet) {
      if (this.ephemeralSessionRecords.has(id)) {
        const rec = this.ephemeralSessionRecords.get(id)!;
        if (!rec.manuallyRestored) {
          this.ephemeralSessionRecords.set(id, { ...rec, manuallyRestored: true });
          this.ephemeralRestoredKeys.add(id);
          restoredCount++;
        }
      } else if (id.startsWith('ephemeral:')) {
        this.ephemeralRestoredKeys.add(id);
      }

      // 3. 同步恢复当前页面 DOM 显示
      this.hideController.restoreByContentId(id);
      for (const entry of this.hideController.getTrackedStates()) {
        if (entry.identity.sessionKey === id) {
          this.hideController.clearVisualState(entry.element);
        }
      }
    }

    return restoredCount;
  }

  /**
   * 将招聘者设为白名单并立即恢复该招聘者关联的所有已隐藏内容
   */
  public async whitelistRecruiterAndRestore(
    recruiterId: string,
    label: string
  ): Promise<void> {
    await this.whitelistManager.addRecruiter(recruiterId, label);

    const persisted = this.store.getHiddenRecords();
    let changed = false;
    const next = persisted.map((rec) => {
      if (rec.recruiterId === recruiterId && (!rec.whitelisted || !rec.manuallyRestored)) {
        changed = true;
        return { ...rec, whitelisted: true, manuallyRestored: true };
      }
      return rec;
    });

    if (changed) {
      await this.store.setHiddenRecords(next);
    }

    this.hideController.restoreByRecruiterId(recruiterId);
  }

  /**
   * 获取所有处于已隐藏/折叠状态（尚未恢复）的记录，供 UI 管理列表展示
   */
  public getActiveHiddenRecords(): HiddenRecord[] {
    const persistedActive = this.store
      .getHiddenRecords()
      .filter((r) => !r.manuallyRestored && !r.whitelisted);
    const ephemeralActive = Array.from(this.ephemeralSessionRecords.values()).filter(
      (r) => !r.manuallyRestored && !r.whitelisted
    );
    return [...ephemeralActive, ...persistedActive].sort((a, b) => b.hiddenAt - a.hiddenAt);
  }

  /**
   * 获取全部历史拦截记录（包含已手动恢复项）
   */
  public getAllRecords(): HiddenRecord[] {
    return [
      ...Array.from(this.ephemeralSessionRecords.values()),
      ...this.store.getHiddenRecords()
    ].sort((a, b) => b.hiddenAt - a.hiddenAt);
  }
}
