import { beforeEach, describe, expect, it } from 'vitest';
import { JobShieldRuntime } from '../src/content/index';
import { LocalStore } from '../src/core/storage/local-store';
import { DISCOVERY_HOST_ATTR } from '../src/ui/content/inline-widgets';

describe('JobShield 2.0 Phase 2: 一次配置求职偏好、轻量化页内自动发现与布局安全排序', () => {
  beforeEach(() => {
    document.head.innerHTML = '';
    document.body.innerHTML = '';
  });

  it('一次配置偏好后自动轻量突出高匹配岗位、解释不符原因、按需展开详情且绝不拦截原生卡片与沟通按钮点击', async () => {
    document.body.innerHTML = `
      <ul class="rec-job-list" id="job-list">
        <li class="card-area" id="card-gem">
          <div class="job-card-wrap"><div class="job-card-box">
            <div class="job-info">
              <div class="job-title">
                <a href="/job_detail/gem_01.html" class="job-name">资深前端开发工程师（全职）</a>
                <span class="job-salary">25-35K·15薪</span>
              </div>
              <ul class="tag-list"><li>3-5年</li><li>本科</li><li>TypeScript</li><li>React</li><li>远程办公</li></ul>
            </div>
            <div class="job-card-footer">
              <a href="/gongsi/c_gem.html" class="boss-info"><span class="boss-name">星云数智科技</span></a>
              <span class="company-location">杭州·西湖区</span>
              <button type="button" class="btn-startchat" id="native-chat-btn">立即沟通</button>
            </div>
          </div></div>
        </li>
        <li class="card-area" id="card-excluded">
          <div class="job-card-wrap"><div class="job-card-box">
            <div class="job-info">
              <div class="job-title">
                <a href="/job_detail/out_02.html" class="job-name">前端驻场外包开发</a>
                <span class="job-salary">12-16K</span>
              </div>
              <ul class="tag-list"><li>1-3年</li><li>本科</li><li>Vue</li></ul>
            </div>
            <div class="job-card-footer">
              <a href="/gongsi/c_out.html" class="boss-info"><span class="boss-name">某人力外包服务公司</span></a>
              <span class="company-location">北京·朝阳区</span>
            </div>
          </div></div>
        </li>
        <li class="card-area" id="card-risky-match">
          <div class="job-card-wrap"><div class="job-card-box">
            <div class="job-info">
              <div class="job-title">
                <a href="/job_detail/risk_03.html" class="job-name">资深前端开发工程师（全职·远程）</a>
                <span class="job-salary">26-36K</span>
              </div>
              <ul class="tag-list"><li>3-5年</li><li>本科</li><li>TypeScript</li><li>React</li></ul>
            </div>
            <div class="job-card-footer">
              <a href="/gongsi/c_risk.html" class="boss-info"><span class="boss-name">某软件中心</span></a>
              <span class="company-location">杭州·滨江区</span>
              <div class="info-desc">急招前端开发，感兴趣请加微信详聊技术细节：fe_lead_hz</div>
            </div>
          </div></div>
        </li>
      </ul>
    `;

    const store = new LocalStore();
    const runtime = new JobShieldRuntime({
      doc: document,
      store,
      mountToolbar: true,
      observeMutations: true
    });
    await runtime.start();

    const gemCard = document.getElementById('card-gem')!;
    const excludedCard = document.getElementById('card-excluded')!;
    const riskyMatchCard = document.getElementById('card-risky-match')!;

    // 1. 未配置偏好时：低调显示信息完整度，无“未设置偏好”噪音，不加高匹配绿框
    const initialGemHost = gemCard.querySelector(`[${DISCOVERY_HOST_ATTR}="true"]`)!;
    expect(
      initialGemHost.shadowRoot!.querySelector('[data-testid="inline-match-pill"]')?.textContent
    ).toContain('信息完整度');
    expect(gemCard.hasAttribute('data-jobshield-highlight')).toBe(false);

    // 2. 用户配置一次求职偏好（含“全职 + 远程”双维度与排除词“外包”） -> 页面无需手动刷新自动重算
    await store.updateUserPreferences({
      expectedSalaryMin: 22,
      expectedSalaryMax: 36,
      expectedCities: ['杭州'],
      targetRoles: ['前端开发'],
      employmentTypes: ['full_time'],
      workArrangements: ['remote'],
      focusKeywords: ['TypeScript', 'React'],
      excludedKeywords: ['外包']
    });
    await new Promise((r) => setTimeout(r, 25));

    // 高匹配无风险卡片获得轻量左边框高亮 + 单行高匹配胶囊，详情默认折叠不占空间
    expect(gemCard.getAttribute('data-jobshield-highlight')).toBe('high-match');
    const gemShadow = gemCard.querySelector(`[${DISCOVERY_HOST_ATTR}="true"]`)!.shadowRoot!;
    expect(gemShadow.querySelector('[data-testid="inline-match-pill"]')?.textContent).toContain(
      '★ 高匹配'
    );
    const detailPanel = gemShadow.querySelector<HTMLElement>(
      '[data-testid="inline-discovery-detail"]'
    )!;
    expect(detailPanel.hidden).toBe(true);

    // 不符合条件卡片不加高亮，且单行直接说明不符原因（命中排除关键词「外包」）
    expect(excludedCard.hasAttribute('data-jobshield-highlight')).toBe(false);
    const excludedShadow = excludedCard.querySelector(`[${DISCOVERY_HOST_ATTR}="true"]`)!.shadowRoot!;
    expect(
      excludedShadow.querySelector('[data-testid="inline-brief-reason"]')?.textContent
    ).toContain('外包');

    // 存在风险信号（站外加微信 WARN）的高匹配卡片：绝不赋予绿色安全高亮，且独立展示风险标签
    expect(riskyMatchCard.hasAttribute('data-jobshield-highlight')).toBe(false);
    const riskyShadow = riskyMatchCard.querySelector(`[${DISCOVERY_HOST_ATTR}="true"]`)!.shadowRoot!;
    expect(riskyShadow.querySelector('[data-testid="inline-risk-pill"]')?.textContent).toContain(
      '风险'
    );

    // 3. 验证点击“详情 ▾”按需展开三维评分且不触发外层卡片点击；点击原生“立即沟通”按钮正常冒泡
    let cardClickedCount = 0;
    let nativeChatClickedCount = 0;
    gemCard.addEventListener('click', () => {
      cardClickedCount++;
    });
    document.getElementById('native-chat-btn')!.addEventListener('click', () => {
      nativeChatClickedCount++;
    });

    gemShadow
      .querySelector<HTMLButtonElement>('button[data-action="toggle-discovery-detail"]')!
      .click();
    expect(detailPanel.hidden).toBe(false);
    expect(detailPanel.textContent).toContain('15薪 年终结构（未折算进基础月薪）');
    expect(cardClickedCount).toBe(0); // 绝不误触卡片详情跳转

    document.getElementById('native-chat-btn')!.click();
    expect(nativeChatClickedCount).toBe(1);
    expect(cardClickedCount).toBe(1); // BOSS 原生按钮交互 100% 正常

    runtime.stop();
  });

  it('年终 N 薪不错误虚增基础月薪匹配，且修改城市/薪资/岗位/技能偏好后当前页面分数实时变化', async () => {
    document.body.innerHTML = `
      <ul class="rec-job-list">
        <li class="card-area" id="bonus-job">
          <div class="job-card-wrap"><div class="job-card-box">
            <div class="job-info">
              <div class="job-title">
                <a href="/job_detail/bonus_16.html" class="job-name">前端开发工程师</a>
                <span class="job-salary">18-22K·16薪</span>
              </div>
              <ul class="tag-list"><li>3-5年</li><li>本科</li><li>Vue</li></ul>
            </div>
            <div class="job-card-footer">
              <a href="/gongsi/c_bonus.html" class="boss-info"><span class="boss-name">云帆科技</span></a>
              <span class="company-location">杭州·余杭区</span>
            </div>
          </div></div>
        </li>
      </ul>
    `;

    const store = new LocalStore();
    const runtime = new JobShieldRuntime({
      doc: document,
      store,
      mountToolbar: false,
      observeMutations: false
    });
    await runtime.start();

    // 期望基础月薪 25-35K：虽然 22K*16/12 = 29.3K，但按公开基础月薪 18-22K 比对必须判定为低于下限 25K！
    await store.updateUserPreferences({
      expectedSalaryMin: 25,
      expectedSalaryMax: 35
    });
    const lowBaseSal = runtime.getLatestAssessments()[0];
    expect(lowBaseSal.salaryMatchScore!).toBeLessThan(60);
    expect(lowBaseSal.mismatchReasons.some((r) => r.includes('薪资偏低'))).toBe(true);

    // 调整期望薪资为 18-24K 后，薪资完全落入区间，分数大幅上升
    await store.updateUserPreferences({
      expectedSalaryMin: 18,
      expectedSalaryMax: 24,
      expectedCities: ['杭州'],
      targetRoles: ['前端开发'],
      focusKeywords: ['Vue']
    });
    const fullMatch = runtime.getLatestAssessments()[0];
    expect(fullMatch.salaryMatchScore).toBe(100);
    expect(fullMatch.jobMatchScore!).toBeGreaterThanOrEqual(92);

    // 修改城市为“深圳” -> 分数显著下降
    await store.updateUserPreferences({ expectedCities: ['深圳'] });
    const cityChangedScore = runtime.getLatestAssessments()[0].jobMatchScore!;
    expect(cityChangedScore).toBeLessThan(fullMatch.jobMatchScore! - 15);

    // 修改目标岗位为“算法科学家” -> 分数进一步下降
    await store.updateUserPreferences({ targetRoles: ['算法科学家'] });
    const roleChangedScore = runtime.getLatestAssessments()[0].jobMatchScore!;
    expect(roleChangedScore).toBeLessThan(cityChangedScore - 15);

    // 修改关注技能为“Rust” -> 分数继续下降
    await store.updateUserPreferences({ focusKeywords: ['Rust'] });
    const skillChangedScore = runtime.getLatestAssessments()[0].jobMatchScore!;
    expect(skillChangedScore).toBeLessThan(roleChangedScore - 10);

    runtime.stop();
  });

  it('多列 CSS Grid 容器安全降级为轻量高亮（不破坏平台多列布局），且插件暂停后完整恢复原始页面', async () => {
    document.body.innerHTML = `
      <style>
        #homepage-3col-grid { display: grid; grid-template-columns: 1fr 1fr 1fr; gap: 12px; }
      </style>
      <div id="homepage-3col-grid">
        <div class="job-card-box" id="g1">
          <a href="/job_detail/g1.html" class="job-name">Java工程师</a>
          <span class="job-salary">10-15K</span>
          <span class="company-location">北京</span>
        </div>
        <div class="job-card-box" id="g2">
          <a href="/job_detail/g2.html" class="job-name">前端开发工程师</a>
          <span class="job-salary">20-30K</span>
          <span class="company-location">杭州</span>
        </div>
      </div>
    `;

    const gridContainer = document.getElementById('homepage-3col-grid')!;
    const card2 = document.getElementById('g2')!;

    const store = new LocalStore();
    await store.updateUserPreferences({
      expectedCities: ['杭州'],
      targetRoles: ['前端开发']
    });
    await store.updateDiscoveryState({ sortMode: 'match_first' });

    const runtime = new JobShieldRuntime({
      doc: document,
      store,
      mountToolbar: false,
      observeMutations: true
    });
    await runtime.start();

    // 1. 检测到三列 Grid 布局，拒绝注入单列 jobshield-flex-sortable-list，安全降级为仅轻量高亮匹配卡片！
    expect(runtime.rankingController.didDegradeToHighlightOnly()).toBe(true);
    expect(gridContainer.classList.contains('jobshield-flex-sortable-list')).toBe(false);
    expect(card2.style.order).toBe('');
    expect(card2.getAttribute('data-jobshield-highlight')).toBe('high-match');

    // 2. 暂停插件后，所有内联发现标签与高匹配高亮彻底清除，恢复 BOSS 原始页面
    await store.updateFilterSettings({ enabled: false });
    await new Promise((r) => setTimeout(r, 20));
    expect(card2.hasAttribute('data-jobshield-highlight')).toBe(false);
    expect(document.querySelectorAll(`[${DISCOVERY_HOST_ATTR}="true"]`)).toHaveLength(0);

    runtime.stop();
  });
});
