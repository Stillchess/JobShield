import type { ContentIdentity, ContentType } from '../../types/risk';

const JOB_DETAIL_HREF_RE = /\/job_detail\/([a-zA-Z0-9~._-]+)\.html/;
const BOSS_ID_HREF_RE = /\/boss\/([a-zA-Z0-9~._-]+)\.html/;
const COMPANY_ID_HREF_RE = /\/(?:gongsi|gongsir)\/([a-zA-Z0-9~._-]+)\.html/;

function cleanAttr(val: string | null | undefined): string | null {
  if (!val) return null;
  const trimmed = val.trim();
  // 拒绝纯小整数下标（如 "0", "1", "12"）作为稳定持久化 ID
  if (!trimmed || /^\d{1,4}$/.test(trimmed)) {
    return null;
  }
  return trimmed;
}

function makeEphemeralSessionKey(prefix: string, seedText: string): string {
  let hash = 0x811c9dc5;
  for (let i = 0; i < seedText.length; i++) {
    hash ^= seedText.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  return `ephemeral:${prefix}:${(hash >>> 0).toString(16)}`;
}

/**
 * 从职位卡片节点提取唯一身份标识
 * 严格规范：如果无法提取可靠的平台职位 ID，绝不使用列表顺序索引充当稳定 ID
 */
export function extractJobCardIdentity(
  cardEl: HTMLElement,
  meta?: {
    title?: string | null;
    companyName?: string | null;
    recruiterName?: string | null;
  }
): ContentIdentity {
  const directAttr =
    cleanAttr(cardEl.getAttribute('data-encrypt-jobid')) ??
    cleanAttr(cardEl.getAttribute('data-jobid')) ??
    cleanAttr(cardEl.querySelector('[data-encrypt-jobid]')?.getAttribute('data-encrypt-jobid')) ??
    cleanAttr(cardEl.querySelector('[data-jobid]')?.getAttribute('data-jobid'));

  let jobId: string | null = directAttr ? `job:${directAttr}` : null;

  if (!jobId) {
    const linkEl = cardEl.querySelector<HTMLAnchorElement>('a[href*="/job_detail/"]');
    const href = linkEl?.getAttribute('href') ?? '';
    const match = JOB_DETAIL_HREF_RE.exec(href);
    if (match && cleanAttr(match[1])) {
      jobId = `job:${match[1].trim()}`;
    }
  }

  const recruiterId = extractRecruiterId(cardEl, meta?.companyName, meta?.recruiterName);

  if (jobId) {
    return {
      id: jobId,
      sessionKey: jobId,
      reliability: 'stable',
      contentType: 'job_card',
      recruiterId,
      recruiterName: meta?.recruiterName ?? null,
      companyName: meta?.companyName ?? null,
      title: meta?.title ?? null
    };
  }

  const seed = `${meta?.title ?? ''}|${meta?.companyName ?? ''}|${(cardEl.textContent ?? '').slice(0, 120)}`;
  return {
    id: null,
    sessionKey: makeEphemeralSessionKey('job_card', seed),
    reliability: 'ephemeral',
    contentType: 'job_card',
    recruiterId,
    recruiterName: meta?.recruiterName ?? null,
    companyName: meta?.companyName ?? null,
    title: meta?.title ?? null
  };
}

/**
 * 从职位详情页容器与当前 URL 提取唯一身份标识
 */
export function extractJobDetailIdentity(
  detailEl: HTMLElement,
  currentPathname: string = typeof window !== 'undefined' ? window.location.pathname : '',
  meta?: {
    title?: string | null;
    companyName?: string | null;
    recruiterName?: string | null;
  }
): ContentIdentity {
  const urlMatch = JOB_DETAIL_HREF_RE.exec(currentPathname);
  const attrId =
    cleanAttr(detailEl.getAttribute('data-encrypt-jobid')) ??
    cleanAttr(detailEl.getAttribute('data-jobid'));

  let innerLinkId: string | null = null;
  const detailLink = detailEl.querySelector<HTMLAnchorElement>('a[href*="/job_detail/"]');
  if (detailLink) {
    const m = JOB_DETAIL_HREF_RE.exec(detailLink.getAttribute('href') ?? '');
    if (m && cleanAttr(m[1])) {
      innerLinkId = m[1].trim();
    }
  }

  const stableRaw = (urlMatch && cleanAttr(urlMatch[1])) || attrId || innerLinkId;
  const recruiterId = extractRecruiterId(detailEl, meta?.companyName, meta?.recruiterName);

  if (stableRaw) {
    const id = `job:${stableRaw}`;
    return {
      id,
      sessionKey: id,
      reliability: 'stable',
      contentType: 'job_detail',
      recruiterId,
      recruiterName: meta?.recruiterName ?? null,
      companyName: meta?.companyName ?? null,
      title: meta?.title ?? null
    };
  }

  return {
    id: null,
    sessionKey: makeEphemeralSessionKey('job_detail', (detailEl.textContent ?? '').slice(0, 160)),
    reliability: 'ephemeral',
    contentType: 'job_detail',
    recruiterId,
    recruiterName: meta?.recruiterName ?? null,
    companyName: meta?.companyName ?? null,
    title: meta?.title ?? null
  };
}

/**
 * 从聊天沟通消息节点提取唯一身份标识
 */
export function extractChatMessageIdentity(
  msgEl: HTMLElement,
  meta?: {
    recruiterId?: string | null;
    recruiterName?: string | null;
    companyName?: string | null;
  }
): ContentIdentity {
  const mid =
    cleanAttr(msgEl.getAttribute('data-mid')) ??
    cleanAttr(msgEl.getAttribute('data-msg-id')) ??
    cleanAttr(msgEl.getAttribute('data-message-id'));

  const recruiterId =
    cleanAttr(meta?.recruiterId) ??
    extractRecruiterId(msgEl, meta?.companyName, meta?.recruiterName);

  if (mid) {
    const id = `msg:${mid}`;
    return {
      id,
      sessionKey: id,
      reliability: 'stable',
      contentType: 'chat_message',
      recruiterId,
      recruiterName: meta?.recruiterName ?? null,
      companyName: meta?.companyName ?? null,
      title: meta?.recruiterName ? `来自 ${meta.recruiterName} 的招呼` : '聊天招呼消息'
    };
  }

  return {
    id: null,
    sessionKey: makeEphemeralSessionKey(
      'chat_msg',
      `${recruiterId ?? ''}|${(msgEl.textContent ?? '').slice(0, 120)}`
    ),
    reliability: 'ephemeral',
    contentType: 'chat_message',
    recruiterId,
    recruiterName: meta?.recruiterName ?? null,
    companyName: meta?.companyName ?? null,
    title: meta?.recruiterName ? `来自 ${meta.recruiterName} 的招呼` : '聊天招呼消息'
  };
}

export function extractRecruiterId(
  rootEl: HTMLElement,
  companyName?: string | null,
  recruiterName?: string | null
): string | null {
  const direct =
    cleanAttr(rootEl.getAttribute('data-boss-id')) ??
    cleanAttr(rootEl.getAttribute('data-encrypt-bossid')) ??
    cleanAttr(rootEl.querySelector('[data-boss-id]')?.getAttribute('data-boss-id')) ??
    cleanAttr(rootEl.querySelector('[data-encrypt-bossid]')?.getAttribute('data-encrypt-bossid'));

  if (direct) {
    return `recruiter:${direct}`;
  }

  const bossLink = rootEl.querySelector<HTMLAnchorElement>('a[href*="/boss/"]');
  if (bossLink) {
    const m = BOSS_ID_HREF_RE.exec(bossLink.getAttribute('href') ?? '');
    if (m && cleanAttr(m[1])) {
      return `recruiter:${m[1].trim()}`;
    }
  }

  if (companyName?.trim() && recruiterName?.trim()) {
    return `recruiter:${companyName.trim()}::${recruiterName.trim()}`;
  }

  const companyLink = rootEl.querySelector<HTMLAnchorElement>('a[href*="/gongsi/"], a[href*="/gongsir/"]');
  if (companyLink) {
    const m = COMPANY_ID_HREF_RE.exec(companyLink.getAttribute('href') ?? '');
    if (m && cleanAttr(m[1])) {
      return `recruiter:company_${m[1].trim()}`;
    }
  }

  if (companyName?.trim()) {
    return `recruiter:company_${companyName.trim()}`;
  }

  return null;
}

export function isPersistableIdentity(
  identity: ContentIdentity
): identity is ContentIdentity & { id: string; reliability: 'stable' } {
  return identity.reliability === 'stable' && typeof identity.id === 'string' && identity.id.length > 0;
}

export function formatContentTypeLabel(type: ContentType): string {
  switch (type) {
    case 'job_card':
      return '岗位卡片';
    case 'job_detail':
      return '职位详情';
    case 'chat_message':
      return '沟通招呼';
  }
}
