import { beforeEach, describe, expect, it } from 'vitest';
import { scanLoadedJobCandidates } from '../src/features/discovery/job-candidate';
import { JobMatcher } from '../src/features/discovery/job-matcher';
import { evaluateJobQuality } from '../src/features/discovery/job-quality';
import {
  createEmptyUserPreferences,
  sanitizeUserPreferences
} from '../src/features/discovery/preference-model';

describe('Phase D: 优质岗位发现器 — 可配置匹配评分、缺失字段不补全与三分离风险保护', () => {
  beforeEach(() => {
    document.body.innerHTML = '';
  });

  it('用户未填写偏好时绝不擅自假设默认匹配分，且页面缺失字段保持 null 绝不自动补全', () => {
    document.body.innerHTML = `
      <li class="job-card-wrapper" data-encrypt-jobid="job_sparse_1">
        <a class="job-name" href="/job_detail/job_sparse_1.html">TypeScript 开发工程师</a>
      </li>
    `;

    const [{ candidate }] = scanLoadedJobCandidates(document);
    // 验证缺失字段保持 null，绝不脑补薪资、城市、经验或工作性质
    expect(candidate.salaryText).toBeNull();
    expect(candidate.parsedSalary).toBeNull();
    expect(candidate.city).toBeNull();
    expect(candidate.experienceText).toBeNull();
    expect(candidate.employmentType).toBeNull();
    expect(candidate.workArrangement).toBeNull();
    expect(candidate.missingFields).toContain('薪资范围');
    expect(candidate.missingFields).toContain('工作地区');
    expect(candidate.missingFields).toContain('工作性质');

    const matcher = new JobMatcher();
    const emptyPrefs = createEmptyUserPreferences();
    const resNoPref = matcher.assessCandidate(candidate, emptyPrefs);

    expect(resNoPref.hasConfiguredPreferences).toBe(false);
    expect(resNoPref.jobMatchScore).toBeNull();
    // 信息极度残缺时 jobQualityScore 很低
    expect(resNoPref.jobQualityScore).toBeLessThan(35);

    // 当用户仅设置了“期望城市=上海 + 工作性质=远程”，而该卡片缺失城市与工作性质时，绝不默认脑补为匹配！
    const cityOnlyPrefs = sanitizeUserPreferences({
      expectedCities: ['上海'],
      workTypes: ['remote']
    });
    const resMissingTargetFields = matcher.assessCandidate(candidate, cityOnlyPrefs);
    expect(resMissingTargetFields.jobMatchScore).toBeNull();
    expect(
      resMissingTargetFields.dimensionDetails.find((d) => d.dimension === 'location')?.dataAvailable
    ).toBe(false);
  });

  it('可配置偏好与自定义维度权重独立计算 jobMatchScore，并与 jobQualityScore、jobRiskScore 严格分离', () => {
    document.body.innerHTML = `
      <li class="job-card-wrapper" data-encrypt-jobid="job_good_ts">
        <div class="job-card-body">
          <a class="job-name" href="/job_detail/job_good_ts.html">高级前端开发工程师（全职）</a>
          <span class="salary">25-35K·15薪</span>
          <span class="job-area">杭州·西湖区</span>
          <ul class="tag-list">
            <li>3-5年</li>
            <li>本科</li>
            <li>TypeScript</li>
            <li>Vite</li>
            <li>性能优化</li>
          </ul>
          <div class="company-name"><a>云原生数智科技</a></div>
          <ul class="company-tag-list">
            <li>企业服务</li>
            <li>100-499人</li>
          </ul>
          <div class="info-public">陈先生 前端负责人</div>
        </div>
        <div class="job-card-footer">
          <div class="info-desc">负责核心低延迟可视化平台架构研发与工程化体系建设，周末双休。</div>
        </div>
      </li>
    `;

    const [{ candidate }] = scanLoadedJobCandidates(document);
    const quality = evaluateJobQuality(candidate);
    expect(quality.jobQualityScore).toBeGreaterThanOrEqual(85);

    const prefs = sanitizeUserPreferences({
      expectedSalaryMin: 22,
      expectedSalaryMax: 38,
      expectedCities: ['杭州'],
      targetRoles: ['前端开发'],
      workTypes: ['full_time'],
      experienceRequirement: '3-5年',
      focusKeywords: ['TypeScript', '性能优化'],
      excludedIndustries: ['博彩'],
      weights: {
        salary: 1.5,
        location: 1.2,
        roleTitle: 1.5,
        skills: 1.4,
        experience: 1.0,
        workType: 1.0,
        completeness: 0.8,
        keywords: 1.4
      }
    });

    const matcher = new JobMatcher();
    const assessment = matcher.assessCandidate(candidate, prefs);

    expect(assessment.jobMatchScore).not.toBeNull();
    expect(assessment.jobMatchScore!).toBeGreaterThanOrEqual(90);
    expect(assessment.jobQualityScore).toBeGreaterThanOrEqual(85);
    expect(assessment.jobRiskScore).toBe(0);
    expect(assessment.riskAction).toBe('PASS');
    expect(assessment.recommendationReasons.length).toBeGreaterThan(0);

    // 验证自定义权重生效：当把城市改成不匹配的“北京”且大幅调高 location 权重 vs 调低 location 权重，分数明显不同
    const prefsHighLocWeight = sanitizeUserPreferences({
      ...prefs,
      expectedCities: ['北京'],
      weights: { ...prefs.weights, location: 3.0, salary: 0.5, roleTitle: 0.5, skills: 0.5 }
    });
    const prefsLowLocWeight = sanitizeUserPreferences({
      ...prefs,
      expectedCities: ['北京'],
      weights: { ...prefs.weights, location: 0.2, salary: 2.0, roleTitle: 2.0, skills: 2.0 }
    });

    const scoreHighLocPenalty = matcher.assessCandidate(candidate, prefsHighLocWeight).jobMatchScore!;
    const scoreLowLocPenalty = matcher.assessCandidate(candidate, prefsLowLocWeight).jobMatchScore!;
    expect(scoreLowLocPenalty).toBeGreaterThan(scoreHighLocPenalty + 20);
  });

  it('高匹配度绝不替代风险评估：高匹配岗位若存在明确诈骗证据仍然必须触发 BLOCK 拦截与强风险提示', () => {
    document.body.innerHTML = `
      <li class="job-card-wrapper" data-encrypt-jobid="job_high_match_scam">
        <a class="job-name" href="/job_detail/job_high_match_scam.html">资深前端开发工程师（远程）</a>
        <span class="salary">25-35K</span>
        <span class="job-area">杭州·滨江区</span>
        <ul class="tag-list">
          <li>3-5年</li>
          <li>本科</li>
          <li>TypeScript</li>
          <li>React</li>
        </ul>
        <div class="company-name"><a>某网络技术中心</a></div>
        <div class="job-desc">负责前端组件开发，办理入职前需缴纳800元远程设备押金，三个月后退还。</div>
      </li>
    `;

    const [{ candidate }] = scanLoadedJobCandidates(document);
    const prefs = sanitizeUserPreferences({
      expectedSalaryMin: 20,
      expectedSalaryMax: 35,
      expectedCities: ['杭州'],
      targetRoles: ['前端开发'],
      workTypes: ['remote'],
      focusKeywords: ['TypeScript', 'React']
    });

    const matcher = new JobMatcher();
    const assessment = matcher.assessCandidate(candidate, prefs);

    // 匹配度依然客观计算（> 85），但风险检查绝不被绕过：riskAction 必须为 BLOCK，且不生成正面推荐理由
    expect(assessment.jobMatchScore!).toBeGreaterThanOrEqual(85);
    expect(assessment.jobRiskScore).toBeGreaterThanOrEqual(85);
    expect(assessment.riskAction).toBe('BLOCK');
    expect(assessment.recommendationReasons).toHaveLength(0);
    expect(assessment.riskWarnings[0]).toContain('高危风险优先警示');
  });

  it('优质岗位保护规则：高匹配优质岗位若仅含弱疑点（如引导站外加微信）但无明确诈骗证据，仅 WARN 提醒绝不自动 BLOCK', () => {
    document.body.innerHTML = `
      <li class="job-card-wrapper" data-encrypt-jobid="job_good_with_wechat">
        <a class="job-name" href="/job_detail/job_good_with_wechat.html">前端架构师</a>
        <span class="salary">30-45K</span>
        <span class="job-area">上海·徐汇区</span>
        <ul class="tag-list">
          <li>5-10年</li>
          <li>本科</li>
          <li>TypeScript</li>
          <li>微前端</li>
        </ul>
        <div class="company-name"><a>上海智联云软件</a></div>
        <div class="job-desc">负责企业级微前端底座研发，急招可加微信详聊技术栈：tech_lead_sh</div>
      </li>
    `;

    const [{ candidate }] = scanLoadedJobCandidates(document);
    const prefs = sanitizeUserPreferences({
      expectedCities: ['上海'],
      targetRoles: ['前端架构师'],
      focusKeywords: ['TypeScript', '微前端']
    });

    const matcher = new JobMatcher();
    const assessment = matcher.assessCandidate(candidate, prefs);

    expect(assessment.jobMatchScore!).toBeGreaterThanOrEqual(85);
    expect(assessment.riskAction).toBe('WARN');
    expect(assessment.jobRiskScore).toBe(20);
    expect(assessment.riskWarnings.some((w) => w.includes('不能替代安全核实'))).toBe(true);
  });
});
