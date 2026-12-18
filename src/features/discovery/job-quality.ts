import type { JobCandidate, JobQualityAssessment } from '../../types/discovery';

/**
 * 独立计算岗位信息完整度与可信度表现分（jobQualityScore: 0 ~ 100）
 * 规范约束：仅评估招聘信息本身的披露完整度与结构合理性，绝不等同于“企业绝对可靠背书”
 */
export function evaluateJobQuality(candidate: JobCandidate): JobQualityAssessment {
  let score = 0;
  const presentFields: string[] = [];
  const strengths: string[] = [];
  const weaknesses: string[] = [];

  // 1. 岗位名称清晰度 (14 分)
  if (candidate.title && candidate.title.trim().length >= 2) {
    presentFields.push('岗位名称');
    score += 14;
  } else {
    weaknesses.push('缺少明确岗位名称');
  }

  // 2. 薪资披露与区间跨度合理性 (20 分)
  if (candidate.parsedSalary) {
    presentFields.push('薪资范围');
    const { minK, maxK } = candidate.parsedSalary;
    const ratio = minK > 0 ? maxK / minK : 99;
    if (ratio <= 2.0) {
      score += 20;
      strengths.push(`薪资区间跨度清晰（${candidate.salaryText}）`);
    } else if (ratio <= 3.0) {
      score += 13;
    } else {
      score += 6;
      weaknesses.push(`薪资上下限跨度过大（${candidate.salaryText}），建议核实实际定薪区间`);
    }
  } else if (candidate.salaryStatus === 'font_obfuscated') {
    weaknesses.push('薪资受平台字体掩码保护，当前页面未能解析具体数值');
  } else if (candidate.salaryStatus === 'unparseable' || candidate.salaryText) {
    score += 5;
    weaknesses.push(`薪资未标明标准基础月薪区间（${candidate.salaryText ?? '非标准格式'}）`);
  } else {
    weaknesses.push('未标注具体薪资范围');
  }

  // 3. 工作城市/区域明确度 (12 分)
  if (candidate.city) {
    presentFields.push('工作地区');
    score += candidate.city.includes('·') ? 12 : 9;
    if (candidate.city.includes('·')) {
      strengths.push(`工作地点精确到区域（${candidate.city}）`);
    }
  } else {
    weaknesses.push('未提供具体工作地点');
  }

  // 4. 经验与学历要求清晰度 (12 分)
  if (candidate.experienceText) {
    presentFields.push('经验要求');
    score += 6;
  }
  if (candidate.educationText) {
    presentFields.push('学历要求');
    score += 6;
  }

  // 5. 技能栈/专业标签具体度 (16 分)
  if (candidate.skills.length >= 3) {
    presentFields.push('技能标签');
    score += 16;
    strengths.push(`明确列出 ${candidate.skills.length} 项技能要求`);
  } else if (candidate.skills.length >= 1) {
    presentFields.push('技能标签');
    score += 10;
  } else {
    weaknesses.push('未展示具体技能要求标签');
  }

  // 6. 企业信息与行业规模披露度 (14 分)
  if (candidate.companyName) {
    presentFields.push('企业名称');
    score += 6;
  } else {
    weaknesses.push('缺少企业名称');
  }
  if (candidate.industry) {
    presentFields.push('所属行业');
    score += 4;
  }
  if (candidate.companyScale) {
    presentFields.push('企业规模');
    score += 4;
  }

  // 7. 岗位摘要/职责与招聘者信息 (12 分)
  if (candidate.description && candidate.description.trim().length >= 16) {
    presentFields.push('岗位职责摘要');
    score += 8;
    strengths.push('包含具体岗位描述摘要');
  } else if (candidate.description) {
    presentFields.push('岗位职责摘要');
    score += 4;
  }
  if (candidate.recruiterName) {
    presentFields.push('招聘者信息');
    score += candidate.recruiterTitle ? 4 : 2;
  }

  const totalCoreCheckpoints = 10;
  const completenessRatio = Number(
    Math.min(1, presentFields.length / totalCoreCheckpoints).toFixed(2)
  );

  return {
    jobQualityScore: Math.max(0, Math.min(100, Math.round(score))),
    completenessRatio,
    presentFields,
    missingFields: [...candidate.missingFields],
    strengths,
    weaknesses
  };
}
