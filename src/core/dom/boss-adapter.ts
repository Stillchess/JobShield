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
const FORBIDDEN_CONTAINER_TAGS = new Set(['HTML', 'BODY', 'MAIN', 'HEADER', 'FOOTER', 'NAV']);
const FORBIDDEN_CONTAINER_SELECTOR =
  '#wrap, #main, .page-sign, .header-wrap, .side-bar, .job-list-wrapper, .search-job-result, .chat-wrap';

const JOB_CARD_SELECTORS = [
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
  // 若该元素内部包含多个独立职位卡片，说明它是外层列表容器而非单张卡片，严禁隐藏
  const nestedCards = el.querySelectorAll('li.job-card-wrapper, li.job-card-box, [data-jobshield-role="job-card"]');
  if (nestedCards.length > 1) return false;
  return true;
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

  // 1. 扫描岗位列表卡片
  root.querySelectorAll<HTMLElement>(JOB_CARD_SELECTORS).forEach((cardEl) => {
    if (seenElements.has(cardEl) || !isSafeTargetElement(cardEl)) return;
    seenElements.add(cardEl);

    const title = pickText(cardEl, ['.job-name', '.job-title .job-name', '.job-title a', '[data-field="title"]']);
    const salaryText = pickText(cardEl, ['.salary', '.job-info .salary', '[data-field="salary"]']);
    const companyName = pickText(cardEl, ['.company-name a', '.company-name', '.boss-info .company', '[data-field="company"]']);
    const locationText = pickText(cardEl, ['.job-area', '.job-area-wrapper .job-area', '[data-field="city"]']);
    const recruiterRaw = pickText(cardEl, ['.info-public', '.boss-name', '[data-field="recruiter"]']);
    const descText = pickText(cardEl, ['.job-card-footer .info-desc', '.job-desc', '[data-field="desc"]']);
    const tags = pickAllTexts(cardEl, '.tag-list li, .job-card-footer .tag-list li, [data-field="tag"]');

    const experienceText = tags.find((t) => /经验|年|应届|在校/.test(t)) ?? null;
    const educationText = tags.find((t) => /本科|硕士|博士|大专|学历|中专|高中/.test(t)) ?? null;

    // 结构确定性验证：至少能识别出职位名称或薪资子结构，否则认为页面改版结构不确定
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

  // 2. 扫描当前打开的职位详情描述区
  root.querySelectorAll<HTMLElement>(JOB_DETAIL_SELECTORS).forEach((detailEl) => {
    if (seenElements.has(detailEl) || !isSafeTargetElement(detailEl)) return;
    seenElements.add(detailEl);

    const docScope = root;
    const title =
      pickText(detailEl, ['.job-name', '.name h1', '[data-field="title"]']) ??
      pickText(docScope, ['.job-banner .name h1', '.info-primary .name h1']);
    const salaryText =
      pickText(detailEl, ['.salary', '[data-field="salary"]']) ??
      pickText(docScope, ['.job-banner .salary', '.info-primary .salary']);
    const companyName =
      pickText(detailEl, ['.company-name', '[data-field="company"]']) ??
      pickText(docScope, ['.sider-company .company-info a', '.company-info .name']);
    const recruiterName =
      pickText(detailEl, ['.boss-info-attr', '.job-boss-info .name', '[data-field="recruiter"]']) ??
      pickText(docScope, ['.job-boss-info .name']);
    const descBody = pickText(detailEl, ['.job-sec-text', '.detail-content', '[data-field="desc"]']);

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

  // 3. 扫描聊天沟通中的招聘方招呼消息（排除求职者自己发出的消息 .item-myself）
  root.querySelectorAll<HTMLElement>(CHAT_MESSAGE_SELECTORS).forEach((msgEl) => {
    if (seenElements.has(msgEl) || !isSafeTargetElement(msgEl)) return;
    seenElements.add(msgEl);

    const chatRoot = msgEl.closest<HTMLElement>('.chat-conversation, .chat-container') ?? msgEl;
    const recruiterName =
      msgEl.getAttribute('data-recruiter-name') ??
      pickText(chatRoot, ['.user-info .name', '.chat-user .name', '[data-field="recruiter"]']);
    const recruiterIdAttr =
      msgEl.getAttribute('data-recruiter-id') ??
      chatRoot.getAttribute('data-recruiter-id');
    const msgText = pickText(msgEl, ['.text', '.msg-text', 'p', '[data-field="message"]']);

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
