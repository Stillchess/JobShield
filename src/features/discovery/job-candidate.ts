import type { JobCandidate, ParsedSalary, WorkType } from '../../types/discovery';
import {
  extractCompanyAndRecruiter,
  normalizeBossSalaryText,
  queryUniqueJobCardElements
} from '../../core/dom/boss-adapter';
import { extractJobCardIdentity } from '../../core/dom/identity-extractor';

const EXP_TAG_RE = /^(?:经验不限|在校\/应届|应届生|在校生|\d+\s*[-~]\s*\d+\s*年|\d+\s*年以上|\d+\s*年以内|1年以内)$/;
const EDU_TAG_RE = /^(?:学历不限|博士|硕士|本科|大专|中专\/中技|高中|初中及以下)$/;

export function parseSalaryText(raw: string | null | undefined): ParsedSalary | null {
  if (!raw || !raw.trim()) return null;
  const cleaned = raw.trim();

  const monthsMatch = cleaned.match(/[·*×]\s*(\d{2})\s*薪/);
  const months = monthsMatch ? Number(monthsMatch[1]) : 12;

  // 1. 标准月薪 K：如 "15-25K"、"18-30K·15薪"（附加合理性校验防止反爬字体乱序导致 minK > maxK）
  const kMatch = cleaned.match(/(\d+(?:\.\d+)?)\s*[-~至]\s*(\d+(?:\.\d+)?)\s*[kK千]/);
  if (kMatch) {
    const minK = Number(kMatch[1]);
    const maxK = Number(kMatch[2]);
    if (minK <= 0 || maxK < minK || maxK > 500 || months < 12 || months > 36) {
      return null;
    }
    return {
      minK,
      maxK,
      months,
      unit: 'month_k',
      raw: cleaned
    };
  }

  // 2. 万/月：如 "1.5-2.5万"
  const wanMatch = cleaned.match(/(\d+(?:\.\d+)?)\s*[-~至]\s*(\d+(?:\.\d+)?)\s*万(?![/／]?年)/);
  if (wanMatch) {
    return {
      minK: Number(wanMatch[1]) * 10,
      maxK: Number(wanMatch[2]) * 10,
      months,
      unit: 'month_k',
      raw: cleaned
    };
  }

  // 3. 日薪（实习/兼职）：如 "200-300元/天"（按 21.75 工作日近似折算月度等效 K 便于比较，同时保留 unit='day'）
  const dayMatch = cleaned.match(/(\d+(?:\.\d+)?)\s*[-~至]\s*(\d+(?:\.\d+)?)\s*元?\s*[/／]\s*天/);
  if (dayMatch) {
    const minDay = Number(dayMatch[1]);
    const maxDay = Number(dayMatch[2]);
    return {
      minK: Number(((minDay * 21.75) / 1000).toFixed(1)),
      maxK: Number(((maxDay * 21.75) / 1000).toFixed(1)),
      months: 12,
      unit: 'day',
      raw: cleaned
    };
  }

  // 4. 时薪：如 "25-40元/时"
  const hourMatch = cleaned.match(/(\d+(?:\.\d+)?)\s*[-~至]\s*(\d+(?:\.\d+)?)\s*元?\s*[/／]\s*(?:时|小时)/);
  if (hourMatch) {
    return {
      minK: Number(hourMatch[1]),
      maxK: Number(hourMatch[2]),
      months: 12,
      unit: 'hour',
      raw: cleaned
    };
  }

  return null;
}

/**
 * 仅在当前可见文本明确标识工作性质时才提取，否则返回 null（严禁擅自假设缺失字段）
 */
export function detectExplicitWorkType(
  title: string | null,
  tags: string[],
  salaryText: string | null
): WorkType | null {
  const combined = [title ?? '', ...tags].join(' ');
  if (/远程|居家办公|remote/i.test(combined)) return 'remote';
  if (/实习|实习生/.test(combined) || (salaryText && /元\/天/.test(salaryText) && /在校|应届/.test(combined))) {
    return 'internship';
  }
  if (/兼职|日结|小时工|钟点工/.test(combined)) return 'part_time';
  if (/全职/.test(combined)) return 'full_time';
  return null;
}

function queryFirstText(root: ParentNode, selectors: string[]): string | null {
  for (const sel of selectors) {
    const node = root.querySelector(sel);
    const text = node?.textContent?.trim();
    if (text) return text;
  }
  return null;
}

/**
 * 从当前页面单个已加载的真实岗位卡片提取候选岗位数据
 * 严守边界：任何页面未渲染的字段保持 null 并记入 missingFields，绝不脑补或调用未授权接口
 */
export function extractCandidateFromCardElement(
  cardEl: HTMLElement,
  originalOrder: number
): JobCandidate {
  const title = queryFirstText(cardEl, [
    '.job-name',
    '.job-title .job-name',
    '.job-title a',
    '[data-field="title"]'
  ]);
  const salaryText = normalizeBossSalaryText(
    queryFirstText(cardEl, [
      '.job-salary',
      '.salary',
      '.job-info .job-salary',
      '.job-info .salary',
      '[data-field="salary"]'
    ])
  );
  const city = queryFirstText(cardEl, [
    '.company-location',
    '.job-area',
    '.job-area-wrapper .job-area',
    '[data-field="city"]'
  ]);
  const { companyName, recruiterName: recruiterRaw } = extractCompanyAndRecruiter(cardEl);
  const description = queryFirstText(cardEl, [
    '.job-card-footer .info-desc',
    '.job-desc',
    '[data-field="desc"]'
  ]);

  // 公司行业与规模标签
  const companyTagTexts: string[] = [];
  cardEl.querySelectorAll('.company-tag-list li, [data-field="company-tag"]').forEach((li) => {
    const t = li.textContent?.trim();
    if (t) companyTagTexts.push(t);
  });

  const industry =
    queryFirstText(cardEl, ['[data-field="industry"]']) ??
    companyTagTexts.find((t) => !/\d+.*人|未融资|天使轮|A轮|B轮|C轮|D轮|已上市|不需要融资/.test(t)) ??
    null;

  const companyScale =
    queryFirstText(cardEl, ['[data-field="scale"]']) ??
    companyTagTexts.find((t) => /\d+.*人/.test(t)) ??
    null;

  // 岗位要求与技能标签
  const rawJobTags: string[] = [];
  cardEl
    .querySelectorAll('.tag-list:not(.company-tag-list) li, .job-info .tag-list li, .job-card-body .tag-list li, .job-card-footer .tag-list li, [data-field="tag"]')
    .forEach((li) => {
      const t = li.textContent?.trim();
      if (t && !rawJobTags.includes(t)) rawJobTags.push(t);
    });

  const experienceText =
    queryFirstText(cardEl, ['[data-field="experience"]']) ??
    rawJobTags.find((t) => EXP_TAG_RE.test(t) || /\d+-\d+年|经验不限|应届/.test(t)) ??
    null;

  const educationText =
    queryFirstText(cardEl, ['[data-field="education"]']) ??
    rawJobTags.find((t) => EDU_TAG_RE.test(t)) ??
    null;

  const skills = rawJobTags.filter(
    (t) =>
      t !== experienceText &&
      t !== educationText &&
      !EXP_TAG_RE.test(t) &&
      !EDU_TAG_RE.test(t) &&
      !/^(?:全职|兼职|实习|远程)$/.test(t)
  );

  const workType =
    (cardEl.getAttribute('data-work-type') as WorkType | null) ??
    detectExplicitWorkType(title, rawJobTags, salaryText);

  let recruiterName: string | null = recruiterRaw;
  let recruiterTitle: string | null = queryFirstText(cardEl, ['[data-field="recruiter-title"]']);
  if (recruiterRaw && !recruiterTitle) {
    // BOSS 卡片常见格式: "王女士 HRBP" 或 "张先生·技术总监"
    const parts = recruiterRaw.split(/[\s·]+/).filter(Boolean);
    if (parts.length >= 2) {
      recruiterName = parts[0];
      recruiterTitle = parts.slice(1).join(' ');
    }
  }

  const parsedSalary = parseSalaryText(salaryText);

  const missingFields: string[] = [];
  if (!title) missingFields.push('岗位名称');
  if (!salaryText) missingFields.push('薪资范围');
  if (!city) missingFields.push('工作地区');
  if (!experienceText) missingFields.push('经验要求');
  if (!educationText) missingFields.push('学历要求');
  if (!workType) missingFields.push('工作性质');
  if (!companyName) missingFields.push('企业名称');
  if (!industry) missingFields.push('所属行业');
  if (skills.length === 0) missingFields.push('技能标签');
  if (!description) missingFields.push('岗位职责摘要');

  const identity = extractJobCardIdentity(cardEl, {
    title,
    companyName,
    recruiterName
  });

  return {
    identity,
    title,
    salaryText,
    parsedSalary,
    city,
    experienceText,
    educationText,
    workType,
    companyName,
    industry,
    companyScale,
    skills,
    description,
    recruiterName,
    recruiterTitle,
    originalOrder,
    missingFields
  };
}

/**
 * 仅扫描当前页面已正常渲染加载的岗位卡片列表（绝不自动翻页或发起任何后台抓取）
 */
export function scanLoadedJobCandidates(
  root: ParentNode = document
): Array<{ element: HTMLElement; candidate: JobCandidate }> {
  const nodes = queryUniqueJobCardElements(root);
  const results: Array<{ element: HTMLElement; candidate: JobCandidate }> = [];

  nodes.forEach((el, idx) => {
    const existingOrderAttr = el.getAttribute('data-jobshield-orig-order');
    const order = existingOrderAttr !== null ? Number(existingOrderAttr) : idx;
    if (existingOrderAttr === null) {
      el.setAttribute('data-jobshield-orig-order', String(order));
    }
    results.push({
      element: el,
      candidate: extractCandidateFromCardElement(el, order)
    });
  });

  return results;
}
