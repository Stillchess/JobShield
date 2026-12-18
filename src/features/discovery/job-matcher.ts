import type {
  DimensionScoreDetail,
  JobCandidate,
  JobDiscoveryAssessment,
  UserPreferences
} from '../../types/discovery';
import type { EvaluationInput, EvaluationResult } from '../../types/risk';
import { FilterEngine, type EvaluateContextOptions } from '../filtering/filter-engine';
import { evaluateJobQuality } from './job-quality';
import {
  formatWorkTypeLabel,
  hasConfiguredUserPreferences
} from './preference-model';

function parseExpRange(raw: string): { min: number; max: number } | null {
  if (/经验不限|不限/.test(raw)) return { min: 0, max: 99 };
  if (/应届|在校|1年以内/.test(raw)) return { min: 0, max: 1 };
  const range = raw.match(/(\d+)\s*[-~]\s*(\d+)\s*年/);
  if (range) return { min: Number(range[1]), max: Number(range[2]) };
  const above = raw.match(/(\d+)\s*年以上/);
  if (above) return { min: Number(above[1]), max: 30 };
  return null;
}

function buildEvaluationInputFromCandidate(
  candidate: JobCandidate,
  isHighValueCandidate: boolean
): EvaluationInput {
  const fullText = [
    candidate.title,
    candidate.description,
    candidate.skills.join(' '),
    candidate.companyName
  ]
    .filter(Boolean)
    .join(' ');

  return {
    identity: candidate.identity,
    title: candidate.title,
    salaryText: candidate.salaryText,
    experienceText: candidate.experienceText,
    educationText: candidate.educationText,
    companyName: candidate.companyName,
    locationText: candidate.city,
    tags: candidate.skills,
    text: fullText,
    domStructureCertain: Boolean(candidate.title || candidate.salaryText),
    isHighValueCandidate
  };
}

function computeRiskScoreFromEvaluation(evalRes: EvaluationResult): number {
  const { fraudScore, harassmentScore, jobAnomalyScore, privacyScore } = evalRes.scores;
  // 取最高风险维度为主导信号，绝不简单相加伪造诈骗分
  return Math.max(fraudScore, harassmentScore, jobAnomalyScore, privacyScore);
}

/**
 * 优质岗位评估器：
 * 严格分别计算 jobMatchScore、jobQualityScore、jobRiskScore
 * - 未填偏好绝不擅自假设
 * - 页面缺失字段绝不补全为匹配
 * - 高匹配岗位仍然必须经过风险引擎检查，明确诈骗证据绝对优先于匹配度
 */
export class JobMatcher {
  private readonly filterEngine: FilterEngine;

  constructor(filterEngine?: FilterEngine) {
    this.filterEngine = filterEngine ?? new FilterEngine();
  }

  public assessCandidate(
    candidate: JobCandidate,
    preferences: UserPreferences,
    filterOptions?: EvaluateContextOptions
  ): JobDiscoveryAssessment {
    const qualityAssessment = evaluateJobQuality(candidate);
    const jobQualityScore = qualityAssessment.jobQualityScore;
    const hasPrefs = hasConfiguredUserPreferences(preferences);

    const dimensionDetails: DimensionScoreDetail[] = [];
    const matchReasons: string[] = [];
    let weightedSum = 0;
    let activeWeightTotal = 0;
    let salaryMatchScore: number | null = null;

    // 1. 薪资匹配度
    const salaryConfigured =
      preferences.expectedSalaryMin !== null || preferences.expectedSalaryMax !== null;
    if (!salaryConfigured) {
      dimensionDetails.push({
        dimension: 'salary',
        label: '薪资匹配度',
        configured: false,
        dataAvailable: candidate.parsedSalary !== null,
        score: null,
        reason: '未设置期望薪资偏好'
      });
    } else if (!candidate.parsedSalary || candidate.parsedSalary.unit === 'hour') {
      dimensionDetails.push({
        dimension: 'salary',
        label: '薪资匹配度',
        configured: true,
        dataAvailable: false,
        score: null,
        reason: '当前可见数据未提供可比对的月薪范围（缺失字段不予擅自假设）'
      });
    } else {
      const { minK, maxK, months } = candidate.parsedSalary;
      const annualFactor = months / 12;
      const effMin = minK * annualFactor;
      const effMax = maxK * annualFactor;
      const expMin = preferences.expectedSalaryMin ?? effMin;
      const expMax = preferences.expectedSalaryMax ?? Math.max(expMin, effMax);

      let sScore = 0;
      if (effMax >= expMin && effMin <= expMax) {
        // 区间有交集
        const midOffer = (effMin + effMax) / 2;
        sScore = midOffer >= expMin ? 95 : 80;
        matchReasons.push(`薪资匹配（${candidate.salaryText} 覆盖期望区间）`);
      } else if (effMin > expMax) {
        // 高于期望上限：属于正向超出，但提示核实要求
        sScore = 88;
        matchReasons.push(`薪资高于期望上限（${candidate.salaryText}）`);
      } else {
        // 低于期望下限
        const gapRatio = expMin > 0 ? effMax / expMin : 0;
        sScore = Math.max(10, Math.round(gapRatio * 65));
      }

      salaryMatchScore = sScore;
      dimensionDetails.push({
        dimension: 'salary',
        label: '薪资匹配度',
        configured: true,
        dataAvailable: true,
        score: sScore,
        reason: `岗位薪资 ${candidate.salaryText}`
      });
      weightedSum += sScore * preferences.weights.salary;
      activeWeightTotal += preferences.weights.salary;
    }

    // 2. 地区匹配度
    const cityConfigured = preferences.expectedCities.length > 0;
    if (!cityConfigured) {
      dimensionDetails.push({
        dimension: 'location',
        label: '地区匹配度',
        configured: false,
        dataAvailable: Boolean(candidate.city),
        score: null,
        reason: '未设置期望城市偏好'
      });
    } else if (!candidate.city) {
      dimensionDetails.push({
        dimension: 'location',
        label: '地区匹配度',
        configured: true,
        dataAvailable: false,
        score: null,
        reason: '当前岗位未展示工作城市，无法确认地区匹配'
      });
    } else {
      const matchedCity = preferences.expectedCities.find((c) =>
        candidate.city!.toLowerCase().includes(c.toLowerCase())
      );
      const cScore = matchedCity ? 100 : 15;
      if (matchedCity) {
        matchReasons.push(`地区匹配（${candidate.city}）`);
      }
      dimensionDetails.push({
        dimension: 'location',
        label: '地区匹配度',
        configured: true,
        dataAvailable: true,
        score: cScore,
        reason: matchedCity ? `位于期望城市 ${matchedCity}` : `地区为 ${candidate.city}，不在期望城市列表`
      });
      weightedSum += cScore * preferences.weights.location;
      activeWeightTotal += preferences.weights.location;
    }

    // 3. 岗位名称匹配度
    const roleConfigured = preferences.targetRoles.length > 0;
    if (!roleConfigured) {
      dimensionDetails.push({
        dimension: 'roleTitle',
        label: '岗位名称匹配度',
        configured: false,
        dataAvailable: Boolean(candidate.title),
        score: null,
        reason: '未设置目标岗位名称偏好'
      });
    } else if (!candidate.title) {
      dimensionDetails.push({
        dimension: 'roleTitle',
        label: '岗位名称匹配度',
        configured: true,
        dataAvailable: false,
        score: null,
        reason: '当前卡片缺失岗位名称字段'
      });
    } else {
      const lowerTitle = candidate.title.toLowerCase();
      const exactHit = preferences.targetRoles.find((r) =>
        lowerTitle.includes(r.toLowerCase())
      );
      let rScore = 20;
      if (exactHit) {
        rScore = 100;
        matchReasons.push(`目标岗位吻合（${candidate.title}）`);
      } else {
        const partialHit = preferences.targetRoles.find((r) => {
          const tokens = r.toLowerCase().split(/[\s/+-]+/).filter((t) => t.length >= 2);
          return tokens.some((tok) => lowerTitle.includes(tok));
        });
        if (partialHit) {
          rScore = 65;
          matchReasons.push(`岗位方向相近（${candidate.title}）`);
        }
      }
      dimensionDetails.push({
        dimension: 'roleTitle',
        label: '岗位名称匹配度',
        configured: true,
        dataAvailable: true,
        score: rScore,
        reason: `岗位名称：${candidate.title}`
      });
      weightedSum += rScore * preferences.weights.roleTitle;
      activeWeightTotal += preferences.weights.roleTitle;
    }

    // 4. 技能要求与关注关键词匹配度
    const focusConfigured = preferences.focusKeywords.length > 0;
    if (!focusConfigured) {
      dimensionDetails.push({
        dimension: 'skills',
        label: '技能与关注词匹配度',
        configured: false,
        dataAvailable: candidate.skills.length > 0 || Boolean(candidate.description),
        score: null,
        reason: '未设置关注技能或关键词偏好'
      });
    } else if (candidate.skills.length === 0 && !candidate.description && !candidate.title) {
      dimensionDetails.push({
        dimension: 'skills',
        label: '技能与关注词匹配度',
        configured: true,
        dataAvailable: false,
        score: null,
        reason: '页面未展示技能标签或职责描述'
      });
    } else {
      const haystack = [
        candidate.title ?? '',
        candidate.skills.join(' '),
        candidate.description ?? ''
      ]
        .join(' ')
        .toLowerCase();

      const hits = preferences.focusKeywords.filter((kw) =>
        haystack.includes(kw.toLowerCase())
      );
      const ratio = hits.length / preferences.focusKeywords.length;
      const kScore = hits.length === 0 ? 20 : Math.min(100, Math.round(55 + ratio * 45));
      if (hits.length > 0) {
        matchReasons.push(`命中关注技能/关键词：${hits.join('、')}`);
      }
      const combinedWeight = (preferences.weights.skills + preferences.weights.keywords) / 2;
      dimensionDetails.push({
        dimension: 'skills',
        label: '技能与关注词匹配度',
        configured: true,
        dataAvailable: true,
        score: kScore,
        reason: hits.length > 0 ? `匹配关键词：${hits.join('、')}` : '未出现您设置的关注关键词'
      });
      weightedSum += kScore * combinedWeight;
      activeWeightTotal += combinedWeight;
    }

    // 5. 工作经验匹配度
    const expConfigured = preferences.experienceRequirement !== null;
    if (!expConfigured) {
      dimensionDetails.push({
        dimension: 'experience',
        label: '工作经验匹配度',
        configured: false,
        dataAvailable: Boolean(candidate.experienceText),
        score: null,
        reason: '未设置工作经验偏好'
      });
    } else if (!candidate.experienceText) {
      dimensionDetails.push({
        dimension: 'experience',
        label: '工作经验匹配度',
        configured: true,
        dataAvailable: false,
        score: null,
        reason: '当前岗位未标明工作经验要求'
      });
    } else {
      const userRange = parseExpRange(preferences.experienceRequirement!);
      const jobRange = parseExpRange(candidate.experienceText);
      let eScore = 50;
      if (
        candidate.experienceText === preferences.experienceRequirement ||
        /经验不限/.test(candidate.experienceText)
      ) {
        eScore = 95;
        matchReasons.push(`经验要求匹配（${candidate.experienceText}）`);
      } else if (userRange && jobRange) {
        const overlaps = userRange.min <= jobRange.max && jobRange.min <= userRange.max;
        eScore = overlaps ? 90 : 25;
        if (overlaps) matchReasons.push(`经验区间兼容（${candidate.experienceText}）`);
      }
      dimensionDetails.push({
        dimension: 'experience',
        label: '工作经验匹配度',
        configured: true,
        dataAvailable: true,
        score: eScore,
        reason: `岗位要求：${candidate.experienceText}`
      });
      weightedSum += eScore * preferences.weights.experience;
      activeWeightTotal += preferences.weights.experience;
    }

    // 6. 工作性质匹配度（仅当页面明确提供了工作性质才比对，缺失绝不脑补为全职匹配）
    const workTypeConfigured = preferences.workTypes.length > 0;
    if (!workTypeConfigured) {
      dimensionDetails.push({
        dimension: 'workType',
        label: '工作性质匹配度',
        configured: false,
        dataAvailable: candidate.workType !== null,
        score: null,
        reason: '未设置工作性质偏好'
      });
    } else if (!candidate.workType) {
      dimensionDetails.push({
        dimension: 'workType',
        label: '工作性质匹配度',
        configured: true,
        dataAvailable: false,
        score: null,
        reason: '页面未显式标注工作性质（不擅自默认补全）'
      });
    } else {
      const matched = preferences.workTypes.includes(candidate.workType);
      const wScore = matched ? 100 : 10;
      if (matched) {
        matchReasons.push(`工作性质符合（${formatWorkTypeLabel(candidate.workType)}）`);
      }
      dimensionDetails.push({
        dimension: 'workType',
        label: '工作性质匹配度',
        configured: true,
        dataAvailable: true,
        score: wScore,
        reason: `岗位性质：${formatWorkTypeLabel(candidate.workType)}`
      });
      weightedSum += wScore * preferences.weights.workType;
      activeWeightTotal += preferences.weights.workType;
    }

    // 7. 企业与岗位信息完整度加成维度（仅当用户已配置了偏好且 completeness 权重 > 0 时参与匹配参考）
    if (hasPrefs && activeWeightTotal > 0 && preferences.weights.completeness > 0) {
      dimensionDetails.push({
        dimension: 'completeness',
        label: '岗位信息披露完整度',
        configured: true,
        dataAvailable: true,
        score: jobQualityScore,
        reason: `已披露 ${qualityAssessment.presentFields.length} 项关键信息`
      });
      weightedSum += jobQualityScore * (preferences.weights.completeness * 0.35);
      activeWeightTotal += preferences.weights.completeness * 0.35;
    }

    // 8. 排除行业与排除关键词检查
    let excludedHit: string | null = null;
    if (preferences.excludedIndustries.length > 0 && candidate.industry) {
      const hitInd = preferences.excludedIndustries.find((ind) =>
        candidate.industry!.toLowerCase().includes(ind.toLowerCase())
      );
      if (hitInd) {
        excludedHit = `排除行业「${hitInd}」`;
      }
    }
    if (!excludedHit && preferences.excludedKeywords.length > 0) {
      const fullSearch = [
        candidate.title ?? '',
        candidate.companyName ?? '',
        candidate.skills.join(' '),
        candidate.description ?? ''
      ]
        .join(' ')
        .toLowerCase();
      const hitKw = preferences.excludedKeywords.find((kw) =>
        fullSearch.includes(kw.toLowerCase())
      );
      if (hitKw) {
        excludedHit = `排除关键词「${hitKw}」`;
      }
    }

    let jobMatchScore: number | null = null;
    if (hasPrefs) {
      if (activeWeightTotal > 0) {
        jobMatchScore = Math.round(weightedSum / activeWeightTotal);
      } else if (excludedHit) {
        jobMatchScore = 15;
      } else {
        // 用户配置了偏好，但当前岗位对应字段全部缺失，返回 null 避免虚构匹配分
        jobMatchScore = null;
      }

      if (excludedHit && jobMatchScore !== null) {
        jobMatchScore = Math.min(jobMatchScore, 22);
      }
    }

    // 独立风险引擎评估：高匹配或高质量候选岗位传入保护标记（仅在无明确诈骗证据时避免误杀，明确诈骗仍必拦截！）
    const isHighValue =
      (jobMatchScore !== null && jobMatchScore >= 75) || jobQualityScore >= 75;
    const evalInput = buildEvaluationInputFromCandidate(candidate, isHighValue);
    const riskEval = this.filterEngine.evaluate(evalInput, filterOptions);
    const jobRiskScore = computeRiskScoreFromEvaluation(riskEval);

    const riskWarnings = [...riskEval.reasons];
    const recommendationReasons: string[] = [];

    // 严格遵循：高匹配岗位如果存在明显诈骗证据，必须优先提示风险，绝不能推荐或绕过拦截
    if (riskEval.action === 'BLOCK') {
      riskWarnings.unshift(
        '高危风险优先警示：该岗位存在明确诈骗风险证据，匹配分数高绝不代表招聘安全，已触发风险拦截！'
      );
    } else {
      if (jobMatchScore !== null && jobMatchScore >= 78 && !excludedHit) {
        recommendationReasons.push('求职偏好高度契合');
      }
      if (jobQualityScore >= 76) {
        recommendationReasons.push('岗位职责与企业信息披露完整');
      }
      if (jobRiskScore === 0) {
        recommendationReasons.push('本地规则未检出异常风险信号');
      } else if (riskEval.action === 'WARN' || riskEval.action === 'COLLAPSE') {
        riskWarnings.push('岗位匹配度不能替代安全核实，请留意上述风险疑点');
      }
    }

    if (excludedHit) {
      matchReasons.unshift(`命中您的排除偏好：${excludedHit}`);
    }

    return {
      candidate,
      jobMatchScore,
      salaryMatchScore,
      jobQualityScore,
      jobRiskScore,
      riskAction: riskEval.action,
      riskLevel: riskEval.riskLevel,
      hasConfiguredPreferences: hasPrefs,
      excludedHit,
      dimensionDetails,
      matchReasons,
      recommendationReasons,
      riskWarnings,
      qualityAssessment
    };
  }
}
