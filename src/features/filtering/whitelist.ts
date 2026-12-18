import type { ContentIdentity } from '../../types/risk';
import type { WhitelistEntry } from '../../types/state';
import { LocalStore } from '../../core/storage/local-store';
import { WHITELIST_SAFETY_DISCLAIMER } from './filter-engine';

/**
 * 招聘者与指定内容白名单管理模块
 * 规范约束：白名单优先级高于普通过滤规则，但严禁让用户误以为白名单可以保证招聘安全
 */
export class WhitelistManager {
  private readonly store: LocalStore;

  constructor(store: LocalStore) {
    this.store = store;
  }

  public isWhitelisted(identity: ContentIdentity): boolean {
    const entries = this.store.getWhitelist();
    if (entries.length === 0) return false;

    return entries.some((entry) => {
      if (entry.targetType === 'recruiter' && identity.recruiterId) {
        return entry.targetId === identity.recruiterId;
      }
      if (entry.targetType === 'content' && identity.id && identity.reliability === 'stable') {
        return entry.targetId === identity.id;
      }
      return false;
    });
  }

  public async addRecruiter(recruiterId: string, label: string): Promise<WhitelistEntry> {
    const trimmedId = recruiterId.trim();
    if (!trimmedId) {
      throw new Error('无法添加空的招聘者标识至白名单');
    }

    const current = this.store.getWhitelist();
    const existing = current.find(
      (item) => item.targetType === 'recruiter' && item.targetId === trimmedId
    );
    if (existing) return existing;

    const entry: WhitelistEntry = {
      targetId: trimmedId,
      targetType: 'recruiter',
      label: label.trim() || trimmedId,
      addedAt: Date.now(),
      disclaimer: WHITELIST_SAFETY_DISCLAIMER
    };

    await this.store.setWhitelist([entry, ...current]);
    return entry;
  }

  public async addContent(contentId: string, label: string): Promise<WhitelistEntry> {
    const trimmedId = contentId.trim();
    if (!trimmedId || /^\d{1,4}$/.test(trimmedId)) {
      throw new Error('仅支持具有可靠稳定标识的内容加入白名单');
    }

    const current = this.store.getWhitelist();
    const existing = current.find(
      (item) => item.targetType === 'content' && item.targetId === trimmedId
    );
    if (existing) return existing;

    const entry: WhitelistEntry = {
      targetId: trimmedId,
      targetType: 'content',
      label: label.trim() || trimmedId,
      addedAt: Date.now(),
      disclaimer: WHITELIST_SAFETY_DISCLAIMER
    };

    await this.store.setWhitelist([entry, ...current]);
    return entry;
  }

  public async remove(targetId: string): Promise<boolean> {
    const current = this.store.getWhitelist();
    const filtered = current.filter((item) => item.targetId !== targetId);
    if (filtered.length === current.length) return false;
    await this.store.setWhitelist(filtered);
    return true;
  }

  public listEntries(): WhitelistEntry[] {
    return this.store.getWhitelist();
  }

  public getSafetyDisclaimer(): string {
    return WHITELIST_SAFETY_DISCLAIMER;
  }
}
