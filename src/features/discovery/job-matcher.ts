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
  formatEmploymentTypeLabel,
  formatWorkArrangementLabel,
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
 * 优质岗位评估器（JobShield 2.0）：
 * 严格分别计算 jobMatchScore、jobQualityScore、jobRiskScore
 * - 期望薪资默认按岗位公开的基础月薪区间 (K/月) 比对，不将 13/14/15 薪折算进基础月薪
 * - 用工性质 (employmentTypes) 与办公方式 (workArrangements) 独立比对，支持“远程全职”
 * - 未填偏好绝不擅自假设，页面缺失字段绝不假装匹配
 * - 同时给出匹配原因 (matchReasons) 与不匹配原因 (mismatchReasons)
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
    const mismatchReasons: string[] = [];
    let weightedSum = 0;
    let activeWeightTotal = 0;
    let configuredCoreWeightTotal = 0;
    let availableCoreWeightTotal = 0;
    let salaryMatchScore: number | null = null;

    // 1. 薪资匹配度（严格按公开基础月薪区间 K/月 比对；13/14/15薪作为独立附加展示信息，完整覆盖 9 类薪资形态）
    const salaryConfigured =
      preferences.expectedSalaryMin !== null || preferences.expectedSalaryMax !== null;
    if (salaryConfigured) {
      configuredCoreWeightTotal += preferences.weights.salary;
    }

    if (!salaryConfigured) {
      dimensionDetails.push({
        dimension: 'salary',
        label: '薪资匹配度',
        configured: false,
        dataAvailable: candidate.parsedSalary !== null,
        score: null,
        reason: '未设置期望薪资偏好'
      });
    } else if (candidate.salaryStatus === 'font_obfuscated') {
      mismatchReasons.push('薪资含特殊字体掩码无法解析');
      dimensionDetails.push({
        dimension: 'salary',
        label: '薪资匹配度',
        configured: true,
        dataAvailable: false,
        score: null,
        reason: '岗位薪资包含特殊字体编码或未登录掩码，无法可靠解析（不假装匹配）'
      });
    } else if (candidate.salaryStatus === 'unparseable') {
      mismatchReasons.push(`薪资格式无法解析（${candidate.salaryText ?? '非标准月薪'}）`);
      dimensionDetails.push({
        dimension: 'salary',
        label: '薪资匹配度',
        configured: true,
        dataAvailable: false,
        score: null,
        reason: `岗位薪资（${candidate.salaryText ?? '非标准格式'}）无法可靠解析为基础月薪区间（不假装匹配）`
      });
    } else if (!candidate.parsedSalary) {
      mismatchReasons.push('岗位未公开薪资');
      dimensionDetails.push({
        dimension: 'salary',
        label: '薪资匹配度',
        configured: true,
        dataAvailable: false,
        score: null,
        reason: '岗位未公开薪资信息（缺失薪资绝不假装匹配）'
      });
    } else if (candidate.parsedSalary.unit === 'hour') {
      mismatchReasons.push(`时薪制（${candidate.salaryText}）不按固定月薪假装匹配`);
      dimensionDetails.push({
        dimension: 'salary',
        label: '薪资匹配度',
        configured: true,
        dataAvailable: false,
        score: null,
        reason: `岗位为时薪制（${candidate.salaryText}），月工时不确定，不折算假装匹配基础月薪`
      });
    } else {
      const { minK, maxK, months, unit } = candidate.parsedSalary;
      const bonusSuffix = months > 12 ? `（另含 ${months}薪 年终结构）` : '';
      const hasMin = preferences.expectedSalaryMin !== null;
      const hasMax = preferences.expectedSalaryMax !== null;
      const expMin = preferences.expectedSalaryMin ?? 0;
      const expMax = preferences.expectedSalaryMax ?? Number.POSITIVE_INFINITY;

      let sScore = 0;
      let detailReason = '';

      if (minK >= expMin && maxK <= expMax) {
        // 完全落入期望范围（含单边仅设下限 minK >= expMin 或单边仅设上限 maxK <= expMax）
        sScore = 100;
        detailReason = `基础月薪 ${minK}-${maxK}K 完全符合期望范围${bonusSuffix}`;
      } else if (maxK >= expMin && minK <= expMax) {
        // 与期望范围部分重合
        const effUpper = hasMax ? expMax : maxK;
        const overlapLow = Math.max(minK, expMin);
        const overlapHigh = Math.min(maxK, effUpper);
        const jobSpan = Math.max(1, maxK - minK);
        const overlapRatio = Math.max(0.15, (overlapHigh - overlapLow) / jobSpan);
        sScore = Math.min(93, Math.round(72 + overlapRatio * 21));
        detailReason = `基础月薪 ${minK}-${maxK}K 与期望范围部分重合${bonusSuffix}`;
      } else if (hasMax && minK > expMax) {
        // 高于期望上限：若用户仅设置了上限而无下限，说明超出预期区间较多；若设置了区间则给正向合理分
        sScore = hasMin ? 82 : 68;
        detailReason = `基础月薪 ${minK}-${maxK}K 高于期望上限 ${expMax}K${bonusSuffix}`;
      } else {
        // 低于期望下限 (maxK < expMin)
        const gapRatio = expMin > 0 ? maxK / expMin : 0;
        sScore = Math.max(10, Math.round(gapRatio * 58));
        detailReason = `基础月薪上限 ${maxK}K 低于期望下限 ${expMin}K${bonusSuffix}`;
      }

      // 日薪制专门修正：明确标注日薪折算属性，若用户明确只找全职则降低日薪匹配上限
      if (unit === 'day') {
        const onlyWantsFullTime =
          preferences.employmentTypes.length === 1 &&
          preferences.employmentTypes[0] === 'full_time';
        if (onlyWantsFullTime) {
          sScore = Math.min(sScore, 52);
          detailReason = `日薪制（${candidate.salaryText}，按21.75天折算约 ${minK}-${maxK}K/月），与全职固定月薪口径存在差异`;
          mismatchReasons.push(`日薪制（${candidate.salaryText}）非标准全职月薪`);
        } else {
          sScore = Math.min(sScore, 88);
          detailReason = `日薪制（${candidate.salaryText}，按21.75工作日折算约 ${minK}-${maxK}K/月参考）`;
          if (sScore >= 70) {
            matchReasons.push(`日薪折算匹配（${candidate.salaryText}）`);
          } else {
            mismatchReasons.push(`日薪折算偏低（${candidate.salaryText}）`);
          }
        }
      } else {
        if (sScore === 100) {
          matchReasons.push(`薪资完全匹配（${minK}-${maxK}K${bonusSuffix}）`);
        } else if (hasMax && minK > expMax) {
          matchReasons.push(`薪资高于期望上限（${minK}-${maxK}K${bonusSuffix}）`);
        } else if (sScore >= 72) {
          matchReasons.push(`薪资部分重合（${minK}-${maxK}K${bonusSuffix}）`);
        } else {
          mismatchReasons.push(`薪资偏低（${minK}-${maxK}K < 期望 ${expMin}K）`);
        }
      }

      salaryMatchScore = sScore;
      dimensionDetails.push({
        dimension: 'salary',
        label: '薪资匹配度',
        configured: true,
        dataAvailable: true,
        score: sScore,
        reason: detailReason
      });
      weightedSum += sScore * preferences.weights.salary;
      activeWeightTotal += preferences.weights.salary;
      availableCoreWeightTotal += preferences.weights.salary;
    }

    // 2. 地区匹配度
    const cityConfigured = preferences.expectedCities.length > 0;
    if (cityConfigured) {
      configuredCoreWeightTotal += preferences.weights.location;
    }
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
      mismatchReasons.push('未标注工作地区');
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
      } else {
        mismatchReasons.push(`地区不符（${candidate.city}）`);
      }
      dimensionDetails.push({
        dimension: 'location',
        label: '地区匹配度',
        configured: true,
        dataAvailable: true,
        score: cScore,
        reason: matchedCity
          ? `位于期望城市 ${matchedCity}`
          : `地区为 ${candidate.city}，不在期望城市列表`
      });
      weightedSum += cScore * preferences.weights.location;
      activeWeightTotal += preferences.weights.location;
      availableCoreWeightTotal += preferences.weights.location;
    }

    // 3. 岗位名称匹配度
    const roleConfigured = preferences.targetRoles.length > 0;
    if (roleConfigured) {
      configuredCoreWeightTotal += preferences.weights.roleTitle;
    }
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
        } else {
          mismatchReasons.push(`岗位方向不符（${candidate.title}）`);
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
      availableCoreWeightTotal += preferences.weights.roleTitle;
    }

    // 4. 关注技能匹配度
    const focusConfigured = preferences.focusKeywords.length > 0;
    const focusCombinedWeight = (preferences.weights.skills + preferences.weights.keywords) / 2;
    if (focusConfigured) {
      configuredCoreWeightTotal += focusCombinedWeight;
    }
    if (!focusConfigured) {
      dimensionDetails.push({
        dimension: 'skills',
        label: '关注技能匹配度',
        configured: false,
        dataAvailable: candidate.skills.length > 0 || Boolean(candidate.description),
        score: null,
        reason: '未设置关注技能偏好'
      });
    } else if (candidate.skills.length === 0 && !candidate.description && !candidate.title) {
      dimensionDetails.push({
        dimension: 'skills',
        label: '关注技能匹配度',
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
        matchReasons.push(`命中关注技能：${hits.join('、')}`);
      } else {
        mismatchReasons.push(`未命中关注技能（${preferences.focusKeywords.slice(0, 2).join('/')}）`);
      }
      dimensionDetails.push({
        dimension: 'skills',
        label: '关注技能匹配度',
        configured: true,
        dataAvailable: true,
        score: kScore,
        reason: hits.length > 0 ? `匹配技能：${hits.join('、')}` : '未出现您设置的关注技能'
      });
      weightedSum += kScore * focusCombinedWeight;
      activeWeightTotal += focusCombinedWeight;
      availableCoreWeightTotal += focusCombinedWeight;
    }

    // 5. 工作经验匹配度
    const expConfigured = preferences.experienceRequirement !== null;
    if (expConfigured) {
      configuredCoreWeightTotal += preferences.weights.experience;
    }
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
        if (overlaps) {
          matchReasons.push(`经验区间兼容（${candidate.experienceText}）`);
        } else {
          mismatchReasons.push(`经验要求不符（要求 ${candidate.experienceText}）`);
        }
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
      availableCoreWeightTotal += preferences.weights.experience;
    }

    // 6. 用工性质匹配度（全职/兼职/实习，页面未标注绝不默认补全为全职）
    const empConfigured = preferences.employmentTypes.length > 0;
    if (empConfigured) {
      configuredCoreWeightTotal += preferences.weights.workType;
    }
    if (!empConfigured) {
      dimensionDetails.push({
        dimension: 'workType',
        label: '工作性质匹配度',
        configured: false,
        dataAvailable: candidate.employmentType !== null,
        score: null,
        reason: '未设置工作性质偏好'
      });
    } else if (!candidate.employmentType) {
      dimensionDetails.push({
        dimension: 'workType',
        label: '工作性质匹配度',
        configured: true,
        dataAvailable: false,
        score: null,
        reason: '页面未显式标注工作性质（不擅自默认补全）'
      });
    } else {
      const matched = preferences.employmentTypes.includes(candidate.employmentType);
      const wScore = matched ? 100 : 10;
      const label = formatEmploymentTypeLabel(candidate.employmentType);
      if (matched) {
        matchReasons.push(`工作性质符合（${label}）`);
      } else {
        mismatchReasons.push(`工作性质不符（${label}）`);
      }
      dimensionDetails.push({
        dimension: 'workType',
        label: '工作性质匹配度',
        configured: true,
        dataAvailable: true,
        score: wScore,
        reason: `岗位性质：${label}`
      });
      weightedSum += wScore * preferences.weights.workType;
      activeWeightTotal += preferences.weights.workType;
      availableCoreWeightTotal += preferences.weights.workType;
    }

    // 7. 办公方式匹配度（现场/远程/混合，与工作性质独立并存，支持“远程全职”）
    const arrConfigured = preferences.workArrangements.length > 0;
    if (arrConfigured) {
      configuredCoreWeightTotal += preferences.weights.workArrangement;
    }
    if (!arrConfigured) {
      dimensionDetails.push({
        dimension: 'workArrangement',
        label: '办公方式匹配度',
        configured: false,
        dataAvailable: candidate.workArrangement !== null,
        score: null,
        reason: '未设置办公方式偏好'
      });
    } else if (!candidate.workArrangement) {
      dimensionDetails.push({
        dimension: 'workArrangement',
        label: '办公方式匹配度',
        configured: true,
        dataAvailable: false,
        score: null,
        reason: '页面未显式标注办公方式（不擅自默认补全）'
      });
    } else {
      const matched = preferences.workArrangements.includes(candidate.workArrangement);
      const aScore = matched ? 100 : 15;
      const label = formatWorkArrangementLabel(candidate.workArrangement);
      if (matched) {
        matchReasons.push(`办公方式符合（${label}）`);
      } else {
        mismatchReasons.push(`办公方式不符（${label}）`);
      }
      dimensionDetails.push({
        dimension: 'workArrangement',
        label: '办公方式匹配度',
        configured: true,
        dataAvailable: true,
        score: aScore,
        reason: `办公方式：${label}`
      });
      weightedSum += aScore * preferences.weights.workArrangement;
      activeWeightTotal += preferences.weights.workArrangement;
      availableCoreWeightTotal += preferences.weights.workArrangement;
    }

    // 8. 企业与岗位信息完整度加成维度（仅当用户已配置有效匹配项且 completeness 权重 > 0 时作辅助参考）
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

    // 9. 排除行业与排除关键词检查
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
      if (activeWeightTotal > 0 && availableCoreWeightTotal > 0) {
        const observedAvg = weightedSum / activeWeightTotal;
        // 覆盖度置信因子：当用户配置了某项偏好（如期望薪资），而岗位缺失该字段时，绝不把缺失字段当作 100% 匹配
        const coverageRatio =
          configuredCoreWeightTotal > 0
            ? Math.min(1, availableCoreWeightTotal / configuredCoreWeightTotal)
            : 1;
        jobMatchScore = Math.round(observedAvg * (0.65 + 0.35 * coverageRatio));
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

    if (excludedHit) {
      mismatchReasons.unshift(`命中${excludedHit}`);
      matchReasons.unshift(`命中您的排除偏好：${excludedHit}`);
    }

    // 独立风险引擎评估：高匹配或高质量候选岗位传入保护标记（仅在无明确诈骗证据时避免误杀，明确诈骗仍必拦截！）
    const isHighValue =
      (jobMatchScore !== null && jobMatchScore >= 75) || jobQualityScore >= 75;
    const evalInput = buildEvaluationInputFromCandidate(candidate, isHighValue);
    const riskEval = this.filterEngine.evaluate(evalInput, filterOptions);
    const jobRiskScore = computeRiskScoreFromEvaluation(riskEval);

    const riskWarnings = [...riskEval.reasons];
    const recommendationReasons: string[] = [];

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
      mismatchReasons,
      recommendationReasons,
      riskWarnings,
      qualityAssessment
    };
  }
}
