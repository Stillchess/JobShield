import { beforeEach, describe, expect, it } from 'vitest';
import { scanLoadedJobCandidates } from '../src/features/discovery/job-candidate';
import { JobMatcher } from '../src/features/discovery/job-matcher';
import { sanitizeUserPreferences } from '../src/features/discovery/preference-model';

describe('JobShield 2.0 Phase 3: 九类薪资算法、缺失字段防虚增与独立双维度办公建模测试', () => {
  beforeEach(() => {
    document.body.innerHTML = '';
  });

  it('完整覆盖 9 类岗位薪资形态（完全落入 / 部分重合 / 低于下限 / 高于上限 / 缺失 / 日薪 / 时薪 / 特殊字体编码 / 无法解析）', () => {
    // 已知 PUA \uE033\uE033-\uE034\uE031K => 22-30K；未知 PUA \uE105-\uE109K => font_obfuscated
    document.body.innerHTML = `
      <ul class="rec-job-list">
        <li class="card-area" id="s1"><a href="/job_detail/s1.html" class="job-name">前端工程师A</a><span class="job-salary">22-30K·15薪</span><span class="company-location">杭州</span></li>
        <li class="card-area" id="s2"><a href="/job_detail/s2.html" class="job-name">前端工程师B</a><span class="job-salary">16-24K</span><span class="company-location">杭州</span></li>
        <li class="card-area" id="s3"><a href="/job_detail/s3.html" class="job-name">前端工程师C</a><span class="job-salary">10-15K·16薪</span><span class="company-location">杭州</span></li>
        <li class="card-area" id="s4"><a href="/job_detail/s4.html" class="job-name">前端工程师D</a><span class="job-salary">38-55K</span><span class="company-location">杭州</span></li>
        <li class="card-area" id="s5"><a href="/job_detail/s5.html" class="job-name">前端工程师E</a><span class="company-location">杭州</span></li>
        <li class="card-area" id="s6"><a href="/job_detail/s6.html" class="job-name">前端实习生F</a><span class="job-salary">250-350元/天</span><span class="company-location">杭州</span></li>
        <li class="card-area" id="s7"><a href="/job_detail/s7.html" class="job-name">前端兼职G</a><span class="job-salary">60-100元/时</span><span class="company-location">杭州</span></li>
        <li class="card-area" id="s8"><a href="/job_detail/s8.html" class="job-name">前端工程师H</a><span class="job-salary">\uE033\uE033-\uE034\uE031K</span><span class="company-location">杭州</span></li>
        <li class="card-area" id="s9"><a href="/job_detail/s9.html" class="job-name">前端工程师I</a><span class="job-salary">\uE105-\uE109K</span><span class="company-location">杭州</span></li>
        <li class="card-area" id="s10"><a href="/job_detail/s10.html" class="job-name">前端工程师J</a><span class="job-salary">薪资面议</span><span class="company-location">杭州</span></li>
      </ul>
    `;

    const candidates = scanLoadedJobCandidates(document).map((x) => x.candidate);
    const matcher = new JobMatcher();
    const prefs = sanitizeUserPreferences({
      expectedSalaryMin: 20,
      expectedSalaryMax: 32,
      expectedCities: ['杭州'],
      employmentTypes: ['full_time']
    });

    const assessments = candidates.map((c) => matcher.assessCandidate(c, prefs));

    // 1. 完全落入期望范围 (22-30K·15薪 vs 20-32K)：100 分，且 15 薪未把 30K 虚增成 37.5K 超出上限
    expect(assessments[0].candidate.salaryStatus).toBe('parsed_month');
    expect(assessments[0].salaryMatchScore).toBe(100);

    // 2. 部分重合 (16-24K vs 20-32K)：介于 72 ~ 93 分
    expect(assessments[1].salaryMatchScore!).toBeGreaterThanOrEqual(72);
    expect(assessments[1].salaryMatchScore!).toBeLessThan(100);

    // 3. 低于期望下限 (10-15K·16薪 vs 20-32K)：尽管 15*16/12=20K，基础月薪 15K < 20K 仍严格判低于下限！
    expect(assessments[2].salaryMatchScore!).toBeLessThan(55);
    expect(assessments[2].mismatchReasons.some((r) => r.includes('薪资偏低'))).toBe(true);

    // 4. 高于期望上限 (38-55K vs 20-32K)：82 分（区别于完全匹配的 100 分）
    expect(assessments[3].salaryMatchScore).toBe(82);

    // 5. 缺失薪资：salaryMatchScore 为 null，且总匹配分严格低于公开匹配薪资的同城同岗 s1（绝不假装薪资匹配！）
    expect(assessments[4].candidate.salaryStatus).toBe('missing');
    expect(assessments[4].salaryMatchScore).toBeNull();
    expect(assessments[4].jobMatchScore!).toBeLessThan(assessments[0].jobMatchScore! - 10);

    // 6. 日薪制（用户仅勾选了全职 full_time 时，日薪匹配度受上限约束 <= 52 分并提示非全职固定月薪）
    expect(assessments[5].candidate.salaryStatus).toBe('parsed_day');
    expect(assessments[5].salaryMatchScore!).toBeLessThanOrEqual(52);

    // 7. 时薪制：不假装折算成固定月薪
    expect(assessments[6].candidate.salaryStatus).toBe('parsed_hour');
    expect(assessments[6].salaryMatchScore).toBeNull();

    // 8a. 已知登录态 PUA 字体编码 (\uE033\uE033-\uE034\uE031K => 22-30K)：成功解码并获得 100 分
    expect(assessments[7].candidate.salaryStatus).toBe('parsed_month');
    expect(assessments[7].candidate.salaryText).toBe('22-30K');
    expect(assessments[7].salaryMatchScore).toBe(100);

    // 8b. 未知特殊字体编码 (\uE105-\uE109K)：标记 font_obfuscated，拒绝乱猜数字，不假装匹配
    expect(assessments[8].candidate.salaryStatus).toBe('font_obfuscated');
    expect(assessments[8].salaryMatchScore).toBeNull();
    expect(assessments[8].jobMatchScore!).toBeLessThan(assessments[7].jobMatchScore! - 10);

    // 9. 无法可靠解析（“薪资面议”）：标记 unparseable，salaryMatchScore 为 null，不假装匹配
    expect(assessments[9].candidate.salaryStatus).toBe('unparseable');
    expect(assessments[9].salaryMatchScore).toBeNull();
  });

  it('独立表达“远程 + 全职” vs “现场 + 全职” vs “远程 + 兼职”，并保持高匹配诈骗岗位风险绝对优先', () => {
    document.body.innerHTML = `
      <ul class="rec-job-list">
        <li class="card-area">
          <a href="/job_detail/rf_1.html" class="job-name">高级前端工程师（全职）</a>
          <span class="job-salary">25-35K</span>
          <ul class="tag-list"><li>3-5年</li><li>远程办公</li><li>TypeScript</li></ul>
          <span class="company-location">上海</span>
        </li>
        <li class="card-area">
          <a href="/job_detail/of_2.html" class="job-name">高级前端工程师（全职）</a>
          <span class="job-salary">25-35K</span>
          <ul class="tag-list"><li>3-5年</li><li>现场办公</li><li>TypeScript</li></ul>
          <span class="company-location">上海</span>
        </li>
        <li class="card-area">
          <a href="/job_detail/scam_rf_3.html" class="job-name">高级前端工程师（全职·远程）</a>
          <span class="job-salary">25-35K</span>
          <ul class="tag-list"><li>3-5年</li><li>TypeScript</li></ul>
          <span class="company-location">上海</span>
          <div class="job-desc">入职前需缴纳1000元远程电脑押金，刷单垫资返佣。</div>
        </li>
      </ul>
    `;

    const candidates = scanLoadedJobCandidates(document).map((x) => x.candidate);
    expect(candidates[0].employmentType).toBe('full_time');
    expect(candidates[0].workArrangement).toBe('remote');
    expect(candidates[1].employmentType).toBe('full_time');
    expect(candidates[1].workArrangement).toBe('onsite');

    const matcher = new JobMatcher();
    const remoteFullTimePrefs = sanitizeUserPreferences({
      expectedSalaryMin: 22,
      expectedSalaryMax: 36,
      expectedCities: ['上海'],
      targetRoles: ['前端工程师'],
      employmentTypes: ['full_time'],
      workArrangements: ['remote'],
      focusKeywords: ['TypeScript']
    });

    const r1 = matcher.assessCandidate(candidates[0], remoteFullTimePrefs);
    const r2 = matcher.assessCandidate(candidates[1], remoteFullTimePrefs);
    const r3 = matcher.assessCandidate(candidates[2], remoteFullTimePrefs);

    expect(r1.jobMatchScore!).toBeGreaterThan(r2.jobMatchScore! + 10);
    expect(r2.mismatchReasons.some((m) => m.includes('办公方式不符'))).toBe(true);

    // 高匹配诈骗岗位依然被 BLOCK，绝不生成推荐理由
    expect(r3.jobMatchScore!).toBeGreaterThanOrEqual(90);
    expect(r3.riskAction).toBe('BLOCK');
    expect(r3.recommendationReasons).toHaveLength(0);
  });
});
