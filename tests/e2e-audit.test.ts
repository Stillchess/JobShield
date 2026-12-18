import { beforeEach, describe, expect, it } from 'vitest';
import { JobShieldRuntime } from '../src/content/index';
import { LocalStore } from '../src/core/storage/local-store';
import { TOOLBAR_HOST_ID } from '../src/ui/content/page-toolbar';

describe('全方位深度审计测试：白名单非安全背书一致性、抽屉实时同步与 XSS 防注入', () => {
  beforeEach(() => {
    document.head.innerHTML = '';
    document.body.innerHTML = '';
  });

  it('白名单或手动恢复高危岗位后：卡片恢复显示，但优质岗位评估仍保留高风险分与警示，绝不误标为“未见明显异常”', async () => {
    document.body.innerHTML = `
      <ul class="job-list-wrapper">
        <li class="job-card-wrapper" id="wl-scam-card" data-encrypt-jobid="wl_scam_01" data-boss-id="boss_wl_99">
          <a class="job-name" href="/job_detail/wl_scam_01.html">远程前端兼职</a>
          <span class="salary">25-35K</span>
          <span class="job-area">杭州</span>
          <div class="info-public">周经理</div>
          <div class="job-desc">入职前需缴纳800元保证金，刷单垫资立返佣金。</div>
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

    const card = document.getElementById('wl-scam-card')!;
    expect(card.getAttribute('data-jobshield-visual')).toBe('blocked');

    // 将招聘者加入白名单
    await runtime.restoreController.whitelistRecruiterAndRestore('recruiter:boss_wl_99', '周经理');
    await new Promise((r) => setTimeout(r, 20));

    // 1. 卡片已正常显示，不再被隐藏
    expect(card.hasAttribute('data-jobshield-visual')).toBe(false);

    // 2. 但岗位发现评估绝不能把它的 jobRiskScore 抹零或推荐为安全岗位！
    const [assessment] = runtime.getLatestAssessments();
    expect(assessment.riskAction).toBe('PASS');
    expect(assessment.jobRiskScore).toBeGreaterThanOrEqual(85);
    expect(assessment.recommendationReasons).not.toContain('本地规则未检出异常风险信号');
    expect(assessment.riskWarnings.some((w) => w.includes('白名单'))).toBe(true);

    runtime.stop();
  });

  it('页内悬浮抽屉在功能区 3 提交求职偏好后，当场即时刷新出最新匹配度评分（无状态延迟）', async () => {
    document.body.innerHTML = `
      <ul class="job-list-wrapper">
        <li class="job-card-wrapper" data-encrypt-jobid="live_drawer_job_1">
          <a class="job-name" href="/job_detail/live_drawer_job_1.html">高级前端开发工程师</a>
          <span class="salary">25-35K</span>
          <span class="job-area">杭州·西湖区</span>
          <ul class="tag-list"><li>3-5年</li><li>本科</li><li>TypeScript</li></ul>
          <div class="company-name"><a>星河数科</a></div>
        </li>
      </ul>
    `;

    const store = new LocalStore();
    const runtime = new JobShieldRuntime({
      doc: document,
      store,
      mountToolbar: true,
      observeMutations: false
    });
    await runtime.start();

    const toolbarHost = document.getElementById(TOOLBAR_HOST_ID)!;
    const shadow = toolbarHost.shadowRoot!;

    // 打开抽屉并切换到功能区 3
    shadow.querySelector<HTMLButtonElement>('[data-testid="toolbar-toggle-drawer"]')!.click();
    await new Promise((r) => setTimeout(r, 15));

    shadow.querySelector<HTMLButtonElement>('[data-testid="nav-tab-job-discovery"]')!.click();
    await new Promise((r) => setTimeout(r, 15));

    // 初始未填偏好时显示“未配置偏好”
    expect(shadow.querySelector('.js-badge.match')?.textContent).toContain('未配置偏好');

    // 在抽屉表单填入“杭州”与“前端开发”并提交
    const cityInput = shadow.querySelector<HTMLInputElement>('[data-testid="pref-cities"]')!;
    const roleInput = shadow.querySelector<HTMLInputElement>('[data-testid="pref-roles"]')!;
    cityInput.value = '杭州';
    roleInput.value = '前端开发';

    const form = shadow.querySelector<HTMLFormElement>('[data-testid="preference-form"]')!;
    form.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
    await new Promise((r) => setTimeout(r, 30));

    // 抽屉无需关闭重开，当场已刷新为具体高分（>= 90分）
    const updatedBadge = shadow.querySelector('.js-badge.match')?.textContent ?? '';
    expect(updatedBadge).toMatch(/匹配度\s*(9\d|100)分/);

    runtime.stop();
  });

  it('XSS 安全边界防护：恶意岗位名、企业名与招聘者名称在所有面板中均被安全转义，绝不执行脚本', async () => {
    (window as unknown as { __xssTriggered?: boolean }).__xssTriggered = false;

    document.body.innerHTML = `
      <ul class="job-list-wrapper">
        <li class="job-card-wrapper" data-encrypt-jobid="xss_job_1" data-boss-id="xss_boss_1">
          <a class="job-name" href="/job_detail/xss_job_1.html">&lt;img src=x onerror="window.__xssTriggered=true"&gt;刷单员</a>
          <span class="salary">8-12K</span>
          <div class="company-name"><a>"><script>window.__xssTriggered=true</script>某公司</a></div>
          <div class="info-public"><img src=x onerror="window.__xssTriggered=true">黑产HR</div>
          <div class="job-desc">需先交500元服装押金，刷单垫资返利。</div>
        </li>
      </ul>
    `;

    const store = new LocalStore();
    const runtime = new JobShieldRuntime({
      doc: document,
      store,
      mountToolbar: true,
      observeMutations: false
    });
    await runtime.start();

    const toolbarHost = document.getElementById(TOOLBAR_HOST_ID)!;
    const shadow = toolbarHost.shadowRoot!;

    // 打开已隐藏内容管理与岗位发现标签页渲染恶意字段
    shadow.querySelector<HTMLButtonElement>('[data-testid="toolbar-open-hidden"]')!.click();
    await new Promise((r) => setTimeout(r, 15));
    expect(shadow.querySelectorAll('img[onerror], script')).toHaveLength(0);

    shadow.querySelector<HTMLButtonElement>('[data-testid="nav-tab-job-discovery"]')!.click();
    await new Promise((r) => setTimeout(r, 15));
    expect(shadow.querySelectorAll('img[onerror], script')).toHaveLength(0);
    expect((window as unknown as { __xssTriggered?: boolean }).__xssTriggered).toBe(false);

    runtime.stop();
  });

  it('2026 新版 BOSS 直聘 /web/geek/jobs 分栏真实 DOM 兼容测试：精准识别 li.card-area、job-salary、company-location、/gongsi/ 企业名与右侧详情区', async () => {
    document.body.innerHTML = `
      <div class="page-jobs-main">
        <ul class="rec-job-list">
          <li class="card-area is-seen">
            <div class="job-card-wrap">
              <div class="job-card-box">
                <div class="job-info">
                  <div class="job-title clearfix">
                    <a href="/job_detail/eb520331526970911XR70t-0E1ZT.html" class="job-name">技术总监</a>
                    <span class="job-salary">25-40K</span>
                  </div>
                  <ul class="tag-list">
                    <li>5-10年</li><li>本科</li><li>全栈开发</li><li>互联网/AI</li>
                  </ul>
                </div>
                <div class="job-card-footer">
                  <a href="/gongsi/a949523df6eae1501H183du_ElU~.html?from=top-card" target="_blank" class="boss-info">
                    <span class="boss-name">泉州市鞋捕头信息科技</span>
                  </a>
                  <span class="company-location"> 泉州·鲤城区·大洋百货周边 </span>
                </div>
              </div>
            </div>
          </li>
          <li class="card-area">
            <div class="job-card-wrap">
              <div class="job-card-box">
                <div class="job-info">
                  <div class="job-title clearfix">
                    <a href="/job_detail/scam_2026_live_02.html" class="job-name">线上刷单兼职员</a>
                    <span class="job-salary"><div class="zp-hide-salary">元</div></span>
                  </div>
                  <ul class="tag-list"><li>经验不限</li><li>学历不限</li></ul>
                </div>
                <div class="job-card-footer">
                  <a href="/gongsi/scam_comp_02.html" class="boss-info">
                    <span class="boss-name">某兼职工作室</span>
                  </a>
                  <span class="company-location">泉州·丰泽区</span>
                  <div class="info-desc">需先交500元保证金，刷单垫资立返佣金。</div>
                </div>
              </div>
            </div>
          </li>
        </ul>
        <div class="job-detail-box">
          <div class="job-detail-header">
            <div class="job-detail-info">
              <span class="job-name">技术总监</span>
              <span class="job-salary"><div class="zp-hide-salary">元</div></span>
            </div>
          </div>
          <a href="/job_detail/eb520331526970911XR70t-0E1ZT.html">查看详情</a>
          <div class="job-detail-body">负责公司研发团队技术架构规划与核心系统演进，全程不收任何押金。</div>
        </div>
      </div>
    `;

    const store = new LocalStore();
    await store.updateUserPreferences({
      expectedCities: ['泉州'],
      targetRoles: ['技术总监'],
      focusKeywords: ['全栈开发']
    });

    const runtime = new JobShieldRuntime({
      doc: document,
      store,
      mountToolbar: true,
      observeMutations: false
    });
    await runtime.start();

    // 1. 准确提取出 2 张外层 li.card-area（绝未因内嵌 div.job-card-box 重复翻倍成 4 张！）
    const assessments = runtime.getLatestAssessments();
    expect(assessments).toHaveLength(2);

    const techDirector = assessments.find((a) => a.candidate.title === '技术总监')!;
    expect(techDirector.candidate.companyName).toBe('泉州市鞋捕头信息科技');
    expect(techDirector.candidate.recruiterName).toBeNull();
    expect(techDirector.candidate.city).toContain('泉州·鲤城区');
    expect(techDirector.candidate.salaryText).toBe('25-40K');
    expect(techDirector.jobMatchScore).toBeGreaterThanOrEqual(90);

    // 2. 未登录/掩码 SVG 薪资 "元" 被准确清洗为 null，且诈骗卡片在外层 li.card-area 上成功 BLOCK
    const scamCard = assessments.find((a) => a.candidate.title === '线上刷单兼职员')!;
    expect(scamCard.candidate.salaryText).toBeNull();
    expect(scamCard.riskAction).toBe('BLOCK');
    const cardAreas = document.querySelectorAll<HTMLElement>('li.card-area');
    expect(cardAreas[1].getAttribute('data-jobshield-visual')).toBe('blocked');

    // 3. 在 ul.rec-job-list 上切换“匹配度优先”排序时，CSS order 直接作用于 li.card-area，真实生效！
    await store.updateDiscoveryState({ sortMode: 'match_first' });
    await new Promise((r) => setTimeout(r, 15));
    expect(cardAreas[0].style.order).toBe('0');
    expect(cardAreas[1].style.order).toBe('1');
    expect(
      document.querySelector('ul.rec-job-list')!.classList.contains('jobshield-flex-sortable-list')
    ).toBe(true);

    runtime.stop();
  });

  it('实测回归测试：登录态 PUA 字体加密薪资解码、聊天沟通 PK 系统卡片过滤及页面多次重扫零自重复误报', async () => {
    // \uE037-\uE032\uE031K·\uE032\uE035薪 => 6-10K·14薪
    const puaSalary = '\uE037-\uE032\uE031K·\uE032\uE035薪';

    document.body.innerHTML = `
      <ul class="rec-job-list">
        <li class="card-area">
          <div class="job-card-wrap">
            <div class="job-card-box">
              <div class="job-info">
                <div class="job-title">
                  <a href="/job_detail/pua_job_01.html" class="job-name">驻场运维工程师</a>
                  <span class="job-salary">${puaSalary}</span>
                </div>
                <ul class="tag-list"><li>1-3年</li><li>大专</li><li>Linux</li></ul>
              </div>
              <div class="job-card-footer">
                <a href="/gongsi/comp_pua_01.html" class="boss-info"><span class="boss-name">泉州智维网络</span></a>
                <span class="company-location">泉州·丰泽区</span>
              </div>
            </div>
          </div>
        </li>
      </ul>

      <div class="chat-conversation">
        <div class="user-info">
          <div class="base-info">
            <div class="name-content"><span class="name-text">王先生</span></div>
          </div>
        </div>
        <ul class="im-list">
          <li class="message-item item-friend" data-mid="pk_sys_card_1">
            <div class="message-content">
              <div class="articles-center">
                <div class="message-card-wrap"><p>你与该职位竞争者PK情况：击败85%求职者</p></div>
              </div>
            </div>
          </li>
          <li class="message-item item-friend" data-mid="m_hr_normal_01" data-recruiter-id="hr_wang">
            <div class="message-content">
              <div class="text"><p><span class="text-content">您好，我们岗位双休五险一金全额，全程不收任何押金。</span></p></div>
            </div>
          </li>
          <li class="message-item item-friend" data-mid="m_hr_mkt_02" data-recruiter-id="hr_coach">
            <div class="message-content">
              <div class="text"><p><span class="text-content">同学你好，我们提供一对一大厂导师简历精修服务，助你拿Offer。</span></p></div>
            </div>
          </li>
        </ul>
      </div>
    `;

    const store = new LocalStore();
    await store.updateUserPreferences({
      expectedSalaryMin: 6,
      expectedSalaryMax: 12
    });

    const runtime = new JobShieldRuntime({
      doc: document,
      store,
      mountToolbar: false,
      observeMutations: false
    });
    await runtime.start();

    // 连续触发 4 次全页重扫描（模拟设置变更与 MutationObserver 反复重扫）
    for (let i = 0; i < 4; i++) {
      await runtime.scanAndApply();
    }

    // 1. PUA 私用区字体薪资准确解码为 "6-10K·14薪" 并参与薪资匹配计算
    const [puaAssessment] = runtime.getLatestAssessments();
    expect(puaAssessment.candidate.salaryText).toBe('6-10K·14薪');
    expect(puaAssessment.candidate.parsedSalary?.minK).toBe(6);
    expect(puaAssessment.candidate.parsedSalary?.maxK).toBe(10);
    expect(puaAssessment.candidate.parsedSalary?.months).toBe(14);
    expect(puaAssessment.salaryMatchScore).toBeGreaterThanOrEqual(80);

    // 2. 平台竞争者 PK 系统卡片未被当作招呼扫描；正常 HR 消息经 5 次重扫仍为 PASS（无任何自重复误报！）
    const pkCard = document.querySelector('[data-mid="pk_sys_card_1"]')!;
    const normalMsg = document.querySelector('[data-mid="m_hr_normal_01"]')!;
    const mktMsg = document.querySelector('[data-mid="m_hr_mkt_02"]')!;

    expect(pkCard.hasAttribute('data-jobshield-visual')).toBe(false);
    expect(normalMsg.hasAttribute('data-jobshield-visual')).toBe(false);
    // 轻度营销招呼经过多次重扫保持 WARN，绝不会因自我重复累加升级为 COLLAPSE
    expect(mktMsg.getAttribute('data-jobshield-visual')).toBe('warn');

    runtime.stop();
  });
});
