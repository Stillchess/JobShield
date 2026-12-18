import { beforeEach, describe, expect, it } from 'vitest';
import {
  extractJobCardDetailUrl,
  extractJobCardIdentity
} from '../src/core/dom/identity-extractor';
import { createDefaultFilterSettings } from '../src/features/filtering/filter-settings';
import {
  DiscoverySessionStore,
  filterDiscoveredJobsByCategory,
  isHighMatchSafeJob
} from '../src/features/discovery/discovery-store';
import { extractCandidateFromCardElement, parseSalaryText } from '../src/features/discovery/job-candidate';
import { JobMatcher } from '../src/features/discovery/job-matcher';
import {
  createEmptyUserPreferences,
  sanitizeUserPreferences
} from '../src/features/discovery/preference-model';
import {
  applyConfirmedBossSearch,
  buildBossSearchCriteria
} from '../src/features/discovery/search-assistant';

describe('JobShield 2.1 Unit Tests: 岗位唯一 ID、增量发现缓存、状态机与原生搜索条件生成', () => {
  beforeEach(() => {
    document.head.innerHTML = '';
    document.body.innerHTML = '';
  });

  it('岗位唯一 ID 与真实链接提取：优先使用平台加密 ID，备用结构组合键精确区分同名职位/同公司不同地区或薪资，且不受插件注入节点影响', () => {
    // 1. 含真实职位链接的卡片 -> 提取稳定 ID 与完整真实 detailUrl
    const cardWithLink = document.createElement('li');
    cardWithLink.className = 'card-area';
    cardWithLink.innerHTML = `
      <div class="job-card-box">
        <a class="job-name" href="/job_detail/abc987xyz_01.html">新媒体运营</a>
        <span class="job-salary">5-8K</span>
        <span class="company-location">泉州·丰泽区</span>
        <div class="company-name"><a>海丝传媒</a></div>
      </div>
    `;
    const candidate1 = extractCandidateFromCardElement(cardWithLink, 0);
    expect(candidate1.identity.id).toBe('job:abc987xyz_01');
    expect(candidate1.identity.reliability).toBe('stable');
    expect(candidate1.detailUrl).toContain('/job_detail/abc987xyz_01.html');

    // 2. 拒绝 javascript: 伪协议，且无真实链接时绝不伪造 detailUrl
    const cardMaliciousHref = document.createElement('li');
    cardMaliciousHref.innerHTML = `<a class="job-name" href="javascript:alert(1)">资料员</a>`;
    expect(extractJobCardDetailUrl(cardMaliciousHref)).toBeNull();

    // 3. 无平台稳定 ID 时：备用组合键能区分同名不同公司、同公司不同地区、薪资变化，且插入插件节点后哈希保持恒定
    const makeNoIdCard = (title: string, company: string, city: string, salary: string) => {
      const el = document.createElement('li');
      el.className = 'card-area';
      el.innerHTML = `
        <span class="job-name">${title}</span>
        <span class="job-salary">${salary}</span>
        <span class="company-location">${city}</span>
        <span class="company-name">${company}</span>
      `;
      return el;
    };

    const cA = makeNoIdCard('办公室资料员', '甲公司', '福州·鼓楼区', '4-6K');
    const cSameTitleDiffCompany = makeNoIdCard('办公室资料员', '乙公司', '福州·鼓楼区', '4-6K');
    const cSameCompanyDiffCity = makeNoIdCard('办公室资料员', '甲公司', '泉州·丰泽区', '4-6K');
    const cSameCompanyDiffSalary = makeNoIdCard('办公室资料员', '甲公司', '福州·鼓楼区', '6-8K');

    const idA1 = extractJobCardIdentity(cA, {
      title: '办公室资料员',
      companyName: '甲公司',
      locationText: '福州·鼓楼区',
      salaryText: '4-6K'
    });
    const idDiffComp = extractJobCardIdentity(cSameTitleDiffCompany, {
      title: '办公室资料员',
      companyName: '乙公司',
      locationText: '福州·鼓楼区',
      salaryText: '4-6K'
    });
    const idDiffCity = extractJobCardIdentity(cSameCompanyDiffCity, {
      title: '办公室资料员',
      companyName: '甲公司',
      locationText: '泉州·丰泽区',
      salaryText: '4-6K'
    });
    const idDiffSalary = extractJobCardIdentity(cSameCompanyDiffSalary, {
      title: '办公室资料员',
      companyName: '甲公司',
      locationText: '福州·鼓楼区',
      salaryText: '6-8K'
    });

    expect(idA1.sessionKey).not.toBe(idDiffComp.sessionKey);
    expect(idA1.sessionKey).not.toBe(idDiffCity.sessionKey);
    expect(idA1.sessionKey).not.toBe(idDiffSalary.sessionKey);

    // 注入 JobShield Shadow 宿主节点后重建提取，备用键完全一致
    const injected = document.createElement('div');
    injected.setAttribute('data-jobshield-discovery-host', 'true');
    injected.textContent = '★ 高匹配 92%';
    cA.appendChild(injected);
    const idA2 = extractJobCardIdentity(cA, {
      title: '办公室资料员',
      companyName: '甲公司',
      locationText: '福州·鼓楼区',
      salaryText: '4-6K'
    });
    expect(idA2.sessionKey).toBe(idA1.sessionKey);
  });

  it('DiscoverySessionStore：去重、原生摘要增量缓存（零无效重算）、卡片移除释放 DOM 引用与偏好变更重评', () => {
    document.body.innerHTML = `
      <ul class="rec-job-list" id="list">
        <li class="card-area" id="j1" data-encrypt-jobid="id_001">
          <a class="job-name" href="/job_detail/id_001.html">新媒体运营</a>
          <span class="job-salary">4-7K</span>
          <span class="company-location">福州·台江区</span>
          <ul class="tag-list"><li>在校/应届</li><li>本科</li><li>短视频</li></ul>
          <div class="company-name"><a>榕城文化传媒</a></div>
        </li>
        <!-- 模拟页面过渡帧出现重复岗位 ID -->
        <li class="card-area" id="j1-dup" data-encrypt-jobid="id_001">
          <a class="job-name" href="/job_detail/id_001.html">新媒体运营</a>
          <span class="job-salary">4-7K</span>
          <span class="company-location">福州·台江区</span>
        </li>
        <li class="card-area" id="j2" data-encrypt-jobid="id_002">
          <a class="job-name" href="/job_detail/id_002.html">电销课程顾问</a>
          <span class="job-salary">5-10K</span>
          <span class="company-location">福州·仓山区</span>
          <div class="company-name"><a>某外包咨询</a></div>
        </li>
      </ul>
    `;

    const store = new DiscoverySessionStore();
    const matcher = new JobMatcher();
    const settings = createDefaultFilterSettings();
    const emptyPrefs = createEmptyUserPreferences();

    // 1. 首次扫描（无偏好）：去重后仅保留 2 条有效岗位，且无偏好时 matchScore 严格为 null
    const first = store.ingestDomScan({
      doc: document,
      route: '/web/geek/jobs',
      pathname: '/web/geek/jobs',
      preferences: emptyPrefs,
      settings,
      jobMatcher: matcher,
      resolveEvalFlags: () => ({ isWhitelisted: false, isManuallyRestored: false })
    });

    expect(first.snapshot.totalCount).toBe(2);
    expect(first.snapshot.lifecycle).toBe('ready');
    expect(first.snapshot.jobs[0].matchScore).toBeNull();
    expect(store.getStats()).toEqual({ fullEvaluations: 2, cacheHits: 0, storedCount: 2 });

    // 2. 页面未发生实质变化时再次触发扫描 -> 100% 命中缓存，fullEvaluations 保持为 2 不增长！
    store.ingestDomScan({
      doc: document,
      route: '/web/geek/jobs',
      pathname: '/web/geek/jobs',
      preferences: emptyPrefs,
      settings,
      jobMatcher: matcher,
      resolveEvalFlags: () => ({ isWhitelisted: false, isManuallyRestored: false })
    });
    expect(store.getStats().fullEvaluations).toBe(2);
    expect(store.getStats().cacheHits).toBeGreaterThanOrEqual(2);

    // 3. 动态追加第 3 个岗位 -> 仅新增岗位执行 1 次评估（fullEvaluations: 2 -> 3），且新岗位状态标记为 'new'
    const li3 = document.createElement('li');
    li3.className = 'card-area';
    li3.setAttribute('data-encrypt-jobid', 'id_003');
    li3.innerHTML = `
      <a class="job-name" href="/job_detail/id_003.html">内容运营专员</a>
      <span class="job-salary">4.5-6.5K</span>
      <span class="company-location">泉州·丰泽区</span>
    `;
    document.getElementById('list')!.appendChild(li3);

    const afterAppend = store.ingestDomScan({
      doc: document,
      route: '/web/geek/jobs',
      pathname: '/web/geek/jobs',
      preferences: emptyPrefs,
      settings,
      jobMatcher: matcher,
      resolveEvalFlags: () => ({ isWhitelisted: false, isManuallyRestored: false })
    });
    expect(afterAppend.snapshot.totalCount).toBe(3);
    expect(afterAppend.snapshot.newCount).toBe(1);
    expect(store.getStats().fullEvaluations).toBe(3);
    expect(filterDiscoveredJobsByCategory(afterAppend.snapshot.jobs, 'new_only')).toHaveLength(1);

    // 4. 保存用户求职偏好后 -> 上下文签名改变，全部 3 条可见岗位立即重新评分，排除关键词生效
    const configuredPrefs = sanitizeUserPreferences({
      targetRoles: ['新媒体运营', '内容运营'],
      expectedCities: ['福州', '泉州'],
      expectedSalaryMin: 3.5,
      expectedSalaryMax: 7,
      focusKeywords: ['短视频'],
      excludedKeywords: ['电销']
    });
    const rescored = store.ingestDomScan({
      doc: document,
      route: '/web/geek/jobs',
      pathname: '/web/geek/jobs',
      preferences: configuredPrefs,
      settings,
      jobMatcher: matcher,
      resolveEvalFlags: () => ({ isWhitelisted: false, isManuallyRestored: false })
    });
    const job1 = rescored.snapshot.jobs.find((j) => j.id === 'job:id_001')!;
    const job2Excluded = rescored.snapshot.jobs.find((j) => j.id === 'job:id_002')!;
    expect(job1.matchScore!).toBeGreaterThanOrEqual(85);
    expect(job2Excluded.matchScore!).toBeLessThanOrEqual(22);
    expect(job2Excluded.mismatchReasons.some((r) => r.includes('电销'))).toBe(true);

    // 5. 移除 j2 的原生 DOM 节点后重扫 -> 立即释放 nativeElement 引用并标记 unavailable
    document.getElementById('j2')!.remove();
    const afterRemove = store.ingestDomScan({
      doc: document,
      route: '/web/geek/jobs',
      pathname: '/web/geek/jobs',
      preferences: configuredPrefs,
      settings,
      jobMatcher: matcher,
      resolveEvalFlags: () => ({ isWhitelisted: false, isManuallyRestored: false })
    });
    expect(afterRemove.snapshot.totalCount).toBe(2);
    expect(store.resolveLiveElement('job:id_002', document)).toBeNull();
    expect(store.getRecord('job:id_002')?.status).toBe('unavailable');
  });

  it('风险与匹配度严格独立 + 发现状态机流转（waiting-dom / scanning / unsupported / empty / error 绝不混淆）', () => {
    const store = new DiscoverySessionStore();
    expect(store.getSnapshot().lifecycle).toBe('idle');

    store.setLifecycle('waiting-dom', '/web/geek/jobs', '/web/geek/jobs');
    expect(store.getSnapshot().lifecycle).toBe('waiting-dom');

    // 聊天页无岗位卡片时明确标记 unsupported 而非 empty
    const chatRes = store.ingestDomScan({
      doc: document,
      route: '/web/geek/chat',
      pathname: '/web/geek/chat',
      preferences: createEmptyUserPreferences(),
      settings: createDefaultFilterSettings(),
      jobMatcher: new JobMatcher(),
      resolveEvalFlags: () => ({ isWhitelisted: false, isManuallyRestored: false })
    });
    expect(chatRes.snapshot.lifecycle).toBe('unsupported');
    expect(chatRes.snapshot.pageSupported).toBe(false);

    // 扫描发生异常时明确标记 error，绝不伪装成 empty
    store.setError(new Error('DOM parse interrupted'), '/web/geek/jobs');
    expect(store.getSnapshot().lifecycle).toBe('error');
    expect(store.getSnapshot().errorMessage).toContain('DOM parse interrupted');

    // 高匹配但含风险信号的岗位：matchScore 高，但 isHighMatchSafeJob 必须为 false
    document.body.innerHTML = `
      <ul class="rec-job-list">
        <li class="card-area" data-encrypt-jobid="risky_high_match">
          <a class="job-name" href="/job_detail/risky_high_match.html">新媒体运营</a>
          <span class="job-salary">4-6K</span>
          <span class="company-location">福州</span>
          <div class="info-desc">岗位需先缴纳500元设备押金，刷单垫资立返佣金。</div>
        </li>
      </ul>
    `;
    const riskScan = store.ingestDomScan({
      doc: document,
      route: '/web/geek/jobs',
      pathname: '/web/geek/jobs',
      preferences: sanitizeUserPreferences({
        targetRoles: ['新媒体运营'],
        expectedCities: ['福州'],
        expectedSalaryMin: 3.5,
        expectedSalaryMax: 7
      }),
      settings: createDefaultFilterSettings(),
      jobMatcher: new JobMatcher(),
      resolveEvalFlags: () => ({ isWhitelisted: false, isManuallyRestored: false })
    });
    const rec = riskScan.snapshot.jobs[0];
    expect(rec.matchScore!).toBeGreaterThanOrEqual(85);
    expect(rec.riskScore).toBeGreaterThanOrEqual(85);
    expect(isHighMatchSafeJob(rec)).toBe(false);
  });

  it('BOSS 原生搜索条件生成与用户确认应用：严格分离平台筛选项与本地评分项，绝不将排除词/技能/办公方式塞入搜索框，支持多城市手动轮换', () => {
    const prefs = sanitizeUserPreferences({
      targetRoles: ['新媒体运营'],
      expectedCities: ['福州', '泉州', '莆田'],
      expectedSalaryMin: 3.5,
      expectedSalaryMax: 7,
      employmentTypes: ['full_time'],
      workArrangements: ['hybrid'],
      experienceRequirement: '在校/应届',
      focusKeywords: ['短视频', '内容运营', '剪辑'],
      excludedIndustries: ['外包', '催收'],
      excludedKeywords: ['电销', '保险']
    });

    // 1. 默认第 1 个目标城市“福州”，搜索词严格仅为“新媒体运营”
    const plan0 = buildBossSearchCriteria(prefs, { cityIndex: 0 });
    expect(plan0.queryKeyword).toBe('新媒体运营');
    expect(plan0.activeCity).toBe('福州');
    expect(plan0.salaryLabel).toBe('3.5K—7K');
    expect(plan0.employmentLabel).toBe('全职');
    expect(plan0.experienceLabel).toBe('在校/应届');
    expect(plan0.queryKeyword).not.toMatch(/短视频|混合|电销|外包/);
    expect(plan0.localOnlyScoringTerms.join(' ')).toContain('混合办公');
    expect(plan0.localOnlyScoringTerms.join(' ')).toContain('短视频');
    expect(plan0.localOnlyExclusionTerms.join(' ')).toContain('电销');

    // 2. 手动切换下一目标城市 -> 泉州 -> 莆田
    expect(buildBossSearchCriteria(prefs, { cityIndex: 1 }).activeCity).toBe('泉州');
    expect(buildBossSearchCriteria(prefs, { cityIndex: 2 }).activeCity).toBe('莆田');

    // 3. 在存在可见 BOSS 原生搜索框与筛选项的页面上确认应用
    document.body.innerHTML = `
      <div class="job-search-wrapper">
        <div class="search-input-box">
          <input class="ipt-search" type="text" placeholder="搜索职位、公司" value="" />
          <button type="button" class="btn-search">搜索</button>
        </div>
        <div class="condition-filter-box">
          <a href="javascript:;">福州</a>
          <a href="javascript:;">在校/应届</a>
          <a href="javascript:;">全职</a>
        </div>
      </div>
    `;
    let searchClicked = 0;
    let cityClicked = 0;
    document.querySelector('.btn-search')!.addEventListener('click', () => {
      searchClicked++;
    });
    document.querySelectorAll('.condition-filter-box a')[0].addEventListener('click', () => {
      cityClicked++;
    });

    const applied = applyConfirmedBossSearch(document, plan0, {
      allowPublicSearchUrlNavigation: false
    });
    expect(applied.ok).toBe(true);
    expect(applied.method).toBe('native_dom_controls');
    expect(document.querySelector<HTMLInputElement>('.ipt-search')!.value).toBe('新媒体运营');
    expect(cityClicked).toBe(1);
    expect(searchClicked).toBe(1);
    // 3.5K—7K 跨 BOSS 固定档位，未伪造平台筛选项，如实列入 unmatchedPlatformControls 交由本地精确评分
    expect(applied.unmatchedPlatformControls.some((u) => u.includes('3.5K—7K'))).toBe(true);
    expect(parseSalaryText('3.5-7K')).toEqual({
      minK: 3.5,
      maxK: 7,
      months: 12,
      unit: 'month_k',
      raw: '3.5-7K'
    });
  });
});
