import type { ContentIdentity, ContentType } from '../../types/risk';

const JOB_DETAIL_HREF_RE = /\/job_detail\/([a-zA-Z0-9~._-]+)\.html/;
const JOB_GEEK_QUERY_ID_RE = /[?&](?:encryptJobId|jobId|id)=([a-zA-Z0-9~._-]{6,})/;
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

function extractNativeTextExcludingPluginNodes(rootEl: HTMLElement): string {
  const clone = rootEl.cloneNode(true) as HTMLElement;
  clone
    .querySelectorAll('[data-jobshield-host], [data-jobshield-discovery-host]')
    .forEach((n) => n.remove());
  return (clone.textContent ?? '').replace(/\s+/g, ' ').trim();
}

/**
 * 从岗位卡片中提取真实、可访问的 BOSS 原生职位详情链接：
 * - 仅提取页面真实存在的 <a href>（如 /job_detail/xxx.html），绝不根据内部属性凭空伪造不存在的链接
 * - 严格校验协议（仅允许 https: 或本地测试靶场 http:），拒绝 javascript:/data: 伪协议
 */
export function extractJobCardDetailUrl(
  cardEl: HTMLElement,
  baseHref?: string
): string | null {
  const anchor =
    cardEl.querySelector<HTMLAnchorElement>('a.job-name[href*="/job_detail/"]') ??
    cardEl.querySelector<HTMLAnchorElement>('.job-title a[href*="/job_detail/"]') ??
    cardEl.querySelector<HTMLAnchorElement>('a[href*="/job_detail/"]') ??
    cardEl.querySelector<HTMLAnchorElement>('a.job-name[href*="/web/geek/job"]');

  const rawHref = anchor?.getAttribute('href')?.trim();
  if (!rawHref || /^(?:javascript|data|vbscript):/i.test(rawHref)) {
    return null;
  }

  const fallbackOrigin =
    baseHref ||
    cardEl.ownerDocument?.defaultView?.location?.href ||
    'https://www.zhipin.com';

  try {
    const resolved = new URL(rawHref, fallbackOrigin);
    if (resolved.protocol !== 'https:' && resolved.protocol !== 'http:') {
      return null;
    }
    return resolved.href;
  } catch {
    return null;
  }
}

/**
 * 从职位卡片节点提取唯一身份标识
 * 严格规范：
 * 1. 优先提取平台稳定职位 ID（data-encrypt-jobid / data-jobid / 真实职位链接中的加密 ID）
 * 2. 若页面未暴露平台 ID，采用多维归一化结构字段组合键（标题+企业+地区+薪资+经验+招聘者），
 *    处理同名职位、同公司不同地区/薪资职位及 DOM 节点重建，且绝不受插件自身注入节点影响
 */
export function extractJobCardIdentity(
  cardEl: HTMLElement,
  meta?: {
    title?: string | null;
    companyName?: string | null;
    recruiterName?: string | null;
    locationText?: string | null;
    salaryText?: string | null;
    experienceText?: string | null;
  }
): ContentIdentity {
  const directAttr =
    cleanAttr(cardEl.getAttribute('data-encrypt-jobid')) ??
    cleanAttr(cardEl.getAttribute('data-jobid')) ??
    cleanAttr(cardEl.getAttribute('data-security-id')) ??
    cleanAttr(cardEl.querySelector('[data-encrypt-jobid]')?.getAttribute('data-encrypt-jobid')) ??
    cleanAttr(cardEl.querySelector('[data-jobid]')?.getAttribute('data-jobid'));

  let jobId: string | null = directAttr ? `job:${directAttr}` : null;

  if (!jobId) {
    const linkEl =
      cardEl.querySelector<HTMLAnchorElement>('a[href*="/job_detail/"]') ??
      cardEl.querySelector<HTMLAnchorElement>('a[href*="/web/geek/job"]');
    const href = linkEl?.getAttribute('href') ?? '';
    const detailMatch = JOB_DETAIL_HREF_RE.exec(href);
    const queryMatch = !detailMatch ? JOB_GEEK_QUERY_ID_RE.exec(href) : null;
    const rawMatched = detailMatch?.[1] ?? queryMatch?.[1] ?? null;
    if (rawMatched && cleanAttr(rawMatched)) {
      jobId = `job:${rawMatched.trim()}`;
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

  const structuredParts = [
    meta?.title?.trim() ?? '',
    meta?.companyName?.trim() ?? '',
    recruiterId ?? meta?.recruiterName?.trim() ?? '',
    meta?.locationText?.trim() ?? '',
    meta?.salaryText?.trim() ?? '',
    meta?.experienceText?.trim() ?? ''
  ];
  const hasStructuredIdentity = structuredParts.some((p) => p.length > 0);
  const seed = hasStructuredIdentity
    ? structuredParts.join('|')
    : extractNativeTextExcludingPluginNodes(cardEl).slice(0, 160);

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
