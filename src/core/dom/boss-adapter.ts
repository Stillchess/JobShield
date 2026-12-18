import type { EvaluationInput } from '../../types/risk';
import {
  extractChatMessageIdentity,
  extractJobCardIdentity,
  extractJobDetailIdentity
} from './identity-extractor';

export interface AdaptedDomTarget {
  element: HTMLElement;
  evaluationInput: EvaluationInput;
}

/**
 * 绝不允许被当作单个招聘卡片隐藏的顶层/布局容器标签或选择器
 */
const FORBIDDEN_CONTAINER_TAGS = new Set(['HTML', 'BODY', 'MAIN', 'HEADER', 'FOOTER', 'NAV', 'UL', 'OL']);
const FORBIDDEN_CONTAINER_SELECTOR =
  '#wrap, #main, .page-sign, .header-wrap, .side-bar, .job-list-wrapper, .rec-job-list, .search-job-result, .chat-wrap';

export const JOB_CARD_SELECTORS = [
  'li.card-area',
  'li.job-card-wrapper',
  '.job-card-wrapper',
  'li.job-card-box',
  '.job-card-box',
  '[data-jobshield-role="job-card"]'
].join(', ');

const JOB_DETAIL_SELECTORS = [
  '.job-detail-section',
  '.job-detail-box',
  '[data-jobshield-role="job-detail"]'
].join(', ');

const CHAT_MESSAGE_SELECTORS = [
  '.chat-conversation .message-item:not(.item-myself)',
  '.message-content .item-friend',
  '.chat-message-item[data-sender="recruiter"]',
  '[data-jobshield-role="chat-message"]'
].join(', ');

export interface RawSalaryInspection {
  normalizedText: string | null;
  hasFontObfuscation: boolean;
}

/**
 * 检查并解码 BOSS 直聘薪资节点原始文本：
 * - 已知登录态 Webfont PUA 私用区数字编码（U+E031..U+E03A -> '0'..'9'）直接解码
 * - 未知 PUA 偏移或未登录掩码（如 .zp-hide-salary 仅剩 "元" / "**-**元"）标记 hasFontObfuscation = true 并返回 null
 */
export function inspectBossSalaryElement(
  root: ParentNode,
  selectors: string[]
): RawSalaryInspection {
  for (const sel of selectors) {
    const el = root.querySelector(sel);
    if (!el) continue;
    const hasHideMaskNode = Boolean(el.querySelector('.zp-hide-salary'));
    const raw = el.textContent ?? '';
    if (!raw.trim() && !hasHideMaskNode) continue;

    let decoded = '';
    let encounteredUnknownPua = false;
    for (let i = 0; i < raw.length; i++) {
      const code = raw.charCodeAt(i);
      if (code >= 0xe031 && code <= 0xe03a) {
        decoded += String(code - 0xe031);
      } else if (code >= 0xe000 && code <= 0xf8ff) {
        encounteredUnknownPua = true;
      } else {
        decoded += raw[i];
      }
    }

    if (encounteredUnknownPua) {
      return { normalizedText: null, hasFontObfuscation: true };
    }

    const trimmed = decoded.trim();
    if (hasHideMaskNode && !/\d/.test(trimmed)) {
      return { normalizedText: null, hasFontObfuscation: true };
    }
    if (/^\*+[-~]\*+/.test(trimmed) || trimmed === '元' || trimmed === 'K') {
      return { normalizedText: null, hasFontObfuscation: true };
    }
    if (!trimmed) {
      return { normalizedText: null, hasFontObfuscation: false };
    }
    return { normalizedText: trimmed, hasFontObfuscation: false };
  }
  return { normalizedText: null, hasFontObfuscation: false };
}

/**
 * 解码 BOSS 直聘登录态自定义 Webfont PUA 私用区数字编码（实测 U+E031..U+E03A -> '0'..'9'）
 * 若仅含未登录掩码 "元" 或存在无法识别的其他私用区乱码字符，安全返回 null 防止错解薪资
 */
export function normalizeBossSalaryText(raw: string | null): string | null {
  if (!raw) return null;
  let decoded = '';
  for (let i = 0; i < raw.length; i++) {
    const code = raw.charCodeAt(i);
    if (code >= 0xe031 && code <= 0xe03a) {
      decoded += String(code - 0xe031);
    } else if (code >= 0xe000 && code <= 0xf8ff) {
      return null;
    } else {
      decoded += raw[i];
    }
  }
  const trimmed = decoded.trim();
  if (!trimmed || !/\d/.test(trimmed)) return null;
  return trimmed;
}

export function extractCompanyAndRecruiter(cardEl: ParentNode): {
  companyName: string | null;
  recruiterName: string | null;
} {
  let companyName = pickText(cardEl, [
    '.company-name a',
    '.company-name',
    'a.boss-info[href*="/gongsi/"] .boss-name',
    'a[href*="/gongsi/"] .boss-name',
    '[data-field="company"]'
  ]);

  let recruiterName = pickText(cardEl, ['.info-public', '[data-field="recruiter"]']);

  if (!recruiterName) {
    const bossNameEl = cardEl.querySelector('.boss-name');
    if (bossNameEl) {
      const insideCompanyLink = Boolean(bossNameEl.closest('a[href*="/gongsi/"], a[href*="/gongsir/"]'));
      if (!insideCompanyLink) {
        recruiterName = bossNameEl.textContent?.trim() || null;
      } else if (!companyName) {
        companyName = bossNameEl.textContent?.trim() || null;
      }
    }
  }

  return { companyName, recruiterName };
}

function pickText(root: ParentNode, selectors: string[]): string | null {
  for (const sel of selectors) {
    const el = root.querySelector(sel);
    const txt = el?.textContent?.trim();
    if (txt) return txt;
  }
  return null;
}

function pickAllTexts(root: ParentNode, selector: string): string[] {
  const nodes = root.querySelectorAll(selector);
  const out: string[] = [];
  nodes.forEach((n) => {
    const t = n.textContent?.trim();
    if (t && !out.includes(t)) out.push(t);
  });
  return out;
}

function isSafeTargetElement(el: HTMLElement): boolean {
  if (FORBIDDEN_CONTAINER_TAGS.has(el.tagName)) return false;
  if (el.matches(FORBIDDEN_CONTAINER_SELECTOR)) return false;
  // 若该元素内部包含多个独立职位卡片或多个独立职位标题链接，说明它是外层列表容器而非单张卡片，严禁隐藏
  const nestedListItems = el.querySelectorAll(
    'li.card-area, li.job-card-wrapper, li.job-card-box, [data-jobshield-role="job-card"]'
  );
  if (nestedListItems.length > 1) return false;
  const nestedJobLinks = el.querySelectorAll('a.job-name, a[href*="/job_detail/"]');
  if (nestedJobLinks.length > 1) return false;
  return true;
}

/**
 * 提取去重后的唯一岗位卡片宿主元素：
 * 兼容 2026 版 `ul.rec-job-list > li.card-area > div.job-card-wrap > div.job-card-box`（优先取外层 `li.card-area` 以便列表隐藏与 CSS order 排序），
 * 同时兼容经典版 `li.job-card-wrapper` 与独立 `.job-card-box`
 */
export function queryUniqueJobCardElements(root: ParentNode): HTMLElement[] {
  const rawMatches = Array.from(root.querySelectorAll<HTMLElement>(JOB_CARD_SELECTORS)).filter(
    isSafeTargetElement
  );
  const matchedSet = new Set<HTMLElement>(rawMatches);

  return rawMatches.filter((el) => {
    let ancestor = el.parentElement;
    while (ancestor) {
      if (matchedSet.has(ancestor)) {
        return false; // 外层卡片容器（如 li.card-area）已被选中，跳过内层 div.job-card-box 防止重复扫描
      }
      ancestor = ancestor.parentElement;
    }
    return true;
  });
}

/**
 * 解析 BOSS 直聘页面当前已加载的可见 DOM 节点（岗位卡片、职位详情、聊天招呼）
 * 严格遵循只读已加载节点原则，未知结构自动标记 domStructureCertain = false 安全降级
 */
export function scanBossDomTargets(
  root: ParentNode = document,
  currentPathname: string = typeof window !== 'undefined' ? window.location.pathname : ''
): AdaptedDomTarget[] {
  const targets: AdaptedDomTarget[] = [];
  const seenElements = new Set<HTMLElement>();

  // 1. 扫描岗位列表卡片（兼容 2026 分栏版 li.card-area > div.job-card-box 与经典版 li.job-card-wrapper）
  queryUniqueJobCardElements(root).forEach((cardEl) => {
    if (seenElements.has(cardEl)) return;
    seenElements.add(cardEl);

    const title = pickText(cardEl, ['.job-name', '.job-title .job-name', '.job-title a', '[data-field="title"]']);
    const salaryText = normalizeBossSalaryText(
      pickText(cardEl, ['.job-salary', '.salary', '.job-info .job-salary', '.job-info .salary', '[data-field="salary"]'])
    );
    const { companyName, recruiterName: recruiterRaw } = extractCompanyAndRecruiter(cardEl);
    const locationText = pickText(cardEl, [
      '.company-location',
      '.job-area',
      '.job-area-wrapper .job-area',
      '[data-field="city"]'
    ]);
    const descText = pickText(cardEl, ['.job-card-footer .info-desc', '.info-desc', '.job-desc', '[data-field="desc"]']);
    const tags = pickAllTexts(cardEl, '.tag-list li, .job-card-footer .tag-list li, [data-field="tag"]');

    const experienceText = tags.find((t) => /经验|年|应届|在校/.test(t)) ?? null;
    const educationText = tags.find((t) => /本科|硕士|博士|大专|学历|中专|高中/.test(t)) ?? null;

    // 结构确定性验证：至少能识别出职位名称或有效薪资子结构，否则认为页面改版结构不确定
    const domStructureCertain = Boolean(title || salaryText);

    const identity = extractJobCardIdentity(cardEl, {
      title,
      companyName,
      recruiterName: recruiterRaw
    });

    const fullText = [title, descText, tags.join(' '), companyName]
      .filter(Boolean)
      .join(' ') || (cardEl.textContent ?? '').trim();

    targets.push({
      element: cardEl,
      evaluationInput: {
        identity,
        title,
        salaryText,
        experienceText,
        educationText,
        companyName,
        locationText,
        tags,
        text: fullText,
        domStructureCertain
      }
    });
  });

  // 2. 扫描当前打开的职位详情描述区（兼容独立详情页 .job-detail-section 与 2026 右侧分栏 .job-detail-box）
  root.querySelectorAll<HTMLElement>(JOB_DETAIL_SELECTORS).forEach((detailEl) => {
    if (seenElements.has(detailEl) || !isSafeTargetElement(detailEl)) return;
    seenElements.add(detailEl);

    const docScope = root;
    const title =
      pickText(detailEl, ['.job-detail-info .job-name', '.job-detail-header .job-name', '.job-name', '.name h1', '[data-field="title"]']) ??
      pickText(docScope, ['.job-banner .name h1', '.info-primary .name h1']);
    const salaryText = normalizeBossSalaryText(
      pickText(detailEl, ['.job-detail-info .job-salary', '.job-salary', '.salary', '[data-field="salary"]']) ??
        pickText(docScope, ['.job-banner .salary', '.info-primary .salary'])
    );
    const companyName =
      pickText(detailEl, ['.company-name', '[data-field="company"]']) ??
      pickText(docScope, ['.sider-company .company-info a', '.company-info .name']);
    const recruiterName =
      pickText(detailEl, ['.job-boss-info .name', '.boss-info-attr', '[data-field="recruiter"]']) ??
      pickText(docScope, ['.job-boss-info .name']);
    const descBody = pickText(detailEl, ['.job-sec-text', '.job-detail-body', '.detail-content', '[data-field="desc"]']);

    const domStructureCertain = Boolean(descBody);

    const identity = extractJobDetailIdentity(detailEl, currentPathname, {
      title,
      companyName,
      recruiterName
    });

    targets.push({
      element: detailEl,
      evaluationInput: {
        identity,
        title,
        salaryText,
        companyName,
        text: descBody ?? (detailEl.textContent ?? '').trim(),
        domStructureCertain
      }
    });
  });

  // 3. 扫描聊天沟通中的招聘方招呼消息（排除求职者自己发出的 .item-myself 及平台竞争者 PK 系统卡片）
  root.querySelectorAll<HTMLElement>(CHAT_MESSAGE_SELECTORS).forEach((msgEl) => {
    if (seenElements.has(msgEl) || !isSafeTargetElement(msgEl)) return;
    // 排除系统内置竞争者分析卡片 / 系统提示节点，避免将非招聘者聊天文本误判为招呼
    if (msgEl.querySelector('.articles-center, .message-card-wrap, .system-msg')) return;
    seenElements.add(msgEl);

    const chatRoot = msgEl.closest<HTMLElement>('.chat-conversation, .chat-container') ?? msgEl;
    const recruiterName =
      msgEl.getAttribute('data-recruiter-name') ??
      pickText(chatRoot, [
        '.user-info .name-text',
        '.base-info .name-text',
        '.user-info .name',
        '.chat-user .name',
        '[data-field="recruiter"]'
      ]);
    const recruiterIdAttr =
      msgEl.getAttribute('data-recruiter-id') ??
      chatRoot.getAttribute('data-recruiter-id');
    const msgText = pickText(msgEl, [
      '.text span.text-content',
      '.text',
      '.msg-text',
      '[data-field="message"]'
    ]);

    const domStructureCertain = Boolean(msgText);

    const identity = extractChatMessageIdentity(msgEl, {
      recruiterId: recruiterIdAttr,
      recruiterName
    });

    targets.push({
      element: msgEl,
      evaluationInput: {
        identity,
        text: msgText ?? (msgEl.textContent ?? '').trim(),
        domStructureCertain
      }
    });
  });

  return targets;
}
