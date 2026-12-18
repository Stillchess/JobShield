import type {
  EmploymentType,
  JobCandidate,
  ParsedSalary,
  SalaryParseStatus,
  WorkArrangement,
  WorkType
} from '../../types/discovery';
import {
  extractCompanyAndRecruiter,
  inspectBossSalaryElement,
  queryUniqueJobCardElements
} from '../../core/dom/boss-adapter';
import {
  extractJobCardDetailUrl,
  extractJobCardIdentity
} from '../../core/dom/identity-extractor';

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

  // 2. 万/月：如 "1.5-2.5万"（排除 "12-16万/年" 等年包标法）
  const wanMatch = cleaned.match(/(\d+(?:\.\d+)?)\s*[-~至]\s*(\d+(?:\.\d+)?)\s*万(?![/／]?(?:年|yr))/i);
  if (wanMatch) {
    const minK = Number(wanMatch[1]) * 10;
    const maxK = Number(wanMatch[2]) * 10;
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

  // 3. 元/月（如 BOSS 首页精选职位中的 "5000-5500元/月" 或 "4500-6000元"）
  const yuanMonthMatch = cleaned.match(
    /(\d{4,6})\s*[-~至]\s*(\d{4,6})\s*元(?:\s*[/／]\s*月)?(?![/／]?(?:天|日|时|小时|年))/
  );
  if (yuanMonthMatch) {
    const minYuan = Number(yuanMonthMatch[1]);
    const maxYuan = Number(yuanMonthMatch[2]);
    if (minYuan > 0 && maxYuan >= minYuan) {
      return {
        minK: Number((minYuan / 1000).toFixed(1)),
        maxK: Number((maxYuan / 1000).toFixed(1)),
        months,
        unit: 'month_k',
        raw: cleaned
      };
    }
  }

  // 4. 日薪（实习/兼职）：如 "200-300元/天"（按 21.75 工作日近似折算月度等效参考值，同时明确保留 unit='day'）
  const dayMatch = cleaned.match(/(\d+(?:\.\d+)?)\s*[-~至]\s*(\d+(?:\.\d+)?)\s*元?\s*[/／]\s*(?:天|日)/);
  if (dayMatch) {
    const minDay = Number(dayMatch[1]);
    const maxDay = Number(dayMatch[2]);
    if (minDay <= 0 || maxDay < minDay || maxDay > 20000) {
      return null;
    }
    return {
      minK: Number(((minDay * 21.75) / 1000).toFixed(1)),
      maxK: Number(((maxDay * 21.75) / 1000).toFixed(1)),
      months: 12,
      unit: 'day',
      raw: cleaned
    };
  }

  // 5. 时薪：如 "25-40元/时"
  const hourMatch = cleaned.match(/(\d+(?:\.\d+)?)\s*[-~至]\s*(\d+(?:\.\d+)?)\s*元?\s*[/／]\s*(?:时|小时)/);
  if (hourMatch) {
    const minHour = Number(hourMatch[1]);
    const maxHour = Number(hourMatch[2]);
    if (minHour <= 0 || maxHour < minHour || maxHour > 5000) {
      return null;
    }
    return {
      minK: minHour,
      maxK: maxHour,
      months: 12,
      unit: 'hour',
      raw: cleaned
    };
  }

  return null;
}

/**
 * 独立提取用工性质（全职/兼职/实习）与办公方式（现场/远程/混合）：
 * - 两个维度互不排斥，可同时表达“远程全职”
 * - 仅在当前可见文本明确标识时才提取，否则返回 null（严禁擅自假设缺失字段）
 */
export function detectExplicitWorkAttributes(
  title: string | null,
  tags: string[],
  description: string | null,
  salaryText: string | null
): {
  employmentType: EmploymentType | null;
  workArrangement: WorkArrangement | null;
} {
  const headerText = [title ?? '', ...tags].join(' ');
  const fullText = [headerText, description ?? ''].join(' ');

  let employmentType: EmploymentType | null = null;
  if (
    /实习|实习生/.test(headerText) ||
    (salaryText !== null && /元\s*[/／]\s*天/.test(salaryText) && /在校|应届/.test(headerText))
  ) {
    employmentType = 'internship';
  } else if (/兼职|日结|小时工|钟点工/.test(headerText)) {
    employmentType = 'part_time';
  } else if (/全职/.test(headerText)) {
    employmentType = 'full_time';
  }

  let workArrangement: WorkArrangement | null = null;
  if (/混合办公|半远程|hybrid/i.test(fullText)) {
    workArrangement = 'hybrid';
  } else if (/远程|居家办公|在家办公|无需坐班|remote/i.test(fullText)) {
    workArrangement = 'remote';
  } else if (/现场办公|线下坐班|驻场办公|坐班/.test(fullText)) {
    workArrangement = 'onsite';
  }

  return { employmentType, workArrangement };
}

/**
 * 计算岗位卡片仅基于平台原生 DOM 字段的轻量摘要指纹（完全忽略 JobShield 自身挂载的 Shadow DOM 宿主节点），
 * 用于 MutationObserver 增量扫描时快速跳过内容未发生任何实质变化的岗位卡片。
 */
export function computeNativeJobCardDigest(cardEl: HTMLElement): string {
  const encryptId =
    cardEl.getAttribute('data-encrypt-jobid') ??
    cardEl.getAttribute('data-jobid') ??
    cardEl.querySelector('[data-encrypt-jobid]')?.getAttribute('data-encrypt-jobid') ??
    '';
  const anchor = cardEl.querySelector<HTMLAnchorElement>(
    'a.job-name, .job-title a, a[href*="/job_detail/"]'
  );
  const href = anchor?.getAttribute('href') ?? '';
  const title = queryFirstText(cardEl, [
    '.job-name',
    '.job-title .job-name',
    '.job-title a',
    '[data-field="title"]'
  ]) ?? '';
  const salary = queryFirstText(cardEl, [
    '.job-salary',
    '.salary',
    '.job-info .job-salary',
    '.job-info .salary',
    '[data-field="salary"]'
  ]) ?? '';
  const city = queryFirstText(cardEl, [
    '.company-location',
    '.job-area',
    '.job-area-wrapper .job-area',
    '[data-field="city"]'
  ]) ?? '';
  const company = queryFirstText(cardEl, [
    '.company-name a',
    '.company-name',
    '.boss-name',
    '[data-field="company"]'
  ]) ?? '';
  const desc = queryFirstText(cardEl, [
    '.job-card-footer .info-desc',
    '.info-desc',
    '.job-desc',
    '[data-field="desc"]'
  ]) ?? '';
  const tags: string[] = [];
  cardEl.querySelectorAll('.tag-list li, .company-tag-list li, [data-field="tag"]').forEach((n) => {
    const t = n.textContent?.trim();
    if (t) tags.push(t);
  });
  const workAttrs = `${cardEl.getAttribute('data-employment-type') ?? ''}|${cardEl.getAttribute('data-work-arrangement') ?? ''}|${cardEl.getAttribute('data-work-type') ?? ''}`;

  return [encryptId, href, title, salary, city, company, tags.join(','), desc, workAttrs].join('§');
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
  const salaryInspection = inspectBossSalaryElement(cardEl, [
    '.job-salary',
    '.salary',
    '.job-info .job-salary',
    '.job-info .salary',
    '[data-field="salary"]'
  ]);
  const rawSalaryCandidate = salaryInspection.normalizedText;
  const parsedSalary = parseSalaryText(rawSalaryCandidate);
  // 若文本不含数字（如“面议”）或为无效掩码，salaryText 对外仅保留真实可见有效薪资描述
  const salaryText =
    rawSalaryCandidate && (parsedSalary !== null || /\d|面议|面谈/.test(rawSalaryCandidate))
      ? rawSalaryCandidate
      : null;

  let salaryStatus: SalaryParseStatus = 'missing';
  if (salaryInspection.hasFontObfuscation) {
    salaryStatus = 'font_obfuscated';
  } else if (parsedSalary) {
    salaryStatus =
      parsedSalary.unit === 'day'
        ? 'parsed_day'
        : parsedSalary.unit === 'hour'
          ? 'parsed_hour'
          : 'parsed_month';
  } else if (rawSalaryCandidate) {
    salaryStatus = 'unparseable';
  }
  const city = queryFirstText(cardEl, [
    '.company-location',
    '.job-area',
    '.job-area-wrapper .job-area',
    '[data-field="city"]'
  ]);
  const { companyName, recruiterName: recruiterRaw } = extractCompanyAndRecruiter(cardEl);
  const description = queryFirstText(cardEl, [
    '.job-card-footer .info-desc',
    '.info-desc',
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
      !/^(?:全职|兼职|实习|远程|远程办公|居家办公|现场办公|混合办公)$/.test(t)
  );

  const detectedAttrs = detectExplicitWorkAttributes(title, rawJobTags, description, salaryText);
  const legacyAttr = cardEl.getAttribute('data-work-type') as WorkType | null;
  const employmentType: EmploymentType | null =
    (cardEl.getAttribute('data-employment-type') as EmploymentType | null) ??
    (legacyAttr === 'full_time' || legacyAttr === 'part_time' || legacyAttr === 'internship'
      ? legacyAttr
      : null) ??
    detectedAttrs.employmentType;

  const workArrangement: WorkArrangement | null =
    (cardEl.getAttribute('data-work-arrangement') as WorkArrangement | null) ??
    (legacyAttr === 'remote' ? 'remote' : null) ??
    detectedAttrs.workArrangement;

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

  const missingFields: string[] = [];
  if (!title) missingFields.push('岗位名称');
  if (!parsedSalary) missingFields.push('薪资范围');
  if (!city) missingFields.push('工作地区');
  if (!experienceText) missingFields.push('经验要求');
  if (!educationText) missingFields.push('学历要求');
  if (!employmentType) missingFields.push('工作性质');
  if (!workArrangement) missingFields.push('办公方式');
  if (!companyName) missingFields.push('企业名称');
  if (!industry) missingFields.push('所属行业');
  if (skills.length === 0) missingFields.push('技能标签');
  if (!description) missingFields.push('岗位职责摘要');

  const detailUrl = extractJobCardDetailUrl(cardEl);
  const contentDigest = computeNativeJobCardDigest(cardEl);

  const identity = extractJobCardIdentity(cardEl, {
    title,
    companyName,
    recruiterName,
    locationText: city,
    salaryText: rawSalaryCandidate,
    experienceText
  });

  // 在原生卡片上写入稳定关联键属性，便于页面重渲染核对与点击聚焦定位（不改变任何原生文本或样式）
  const lookupKey = identity.id ?? identity.sessionKey ?? `ephemeral:order_${originalOrder}`;
  if (cardEl.getAttribute('data-jobshield-job-key') !== lookupKey) {
    cardEl.setAttribute('data-jobshield-job-key', lookupKey);
  }

  return {
    identity,
    title,
    salaryText,
    parsedSalary,
    salaryStatus,
    city,
    experienceText,
    educationText,
    employmentType,
    workArrangement,
    companyName,
    industry,
    companyScale,
    skills,
    description,
    recruiterName,
    recruiterTitle,
    detailUrl,
    contentDigest,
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

  // 先读取当前容器内已分配的最大原始序号，确保动态滚动新增的岗位始终获得严格递增的原始序号
  let maxAssignedOrder = -1;
  for (const el of nodes) {
    const attr = el.getAttribute('data-jobshield-orig-order');
    if (attr !== null) {
      const num = Number(attr);
      if (Number.isFinite(num) && num > maxAssignedOrder) {
        maxAssignedOrder = num;
      }
    }
  }

  for (const el of nodes) {
    const existingOrderAttr = el.getAttribute('data-jobshield-orig-order');
    let order: number;
    if (existingOrderAttr !== null && Number.isFinite(Number(existingOrderAttr))) {
      order = Number(existingOrderAttr);
    } else {
      maxAssignedOrder += 1;
      order = maxAssignedOrder;
      el.setAttribute('data-jobshield-orig-order', String(order));
    }
    results.push({
      element: el,
      candidate: extractCandidateFromCardElement(el, order)
    });
  }

  return results;
}
