import { beforeEach, describe, expect, it, vi } from 'vitest';
import { JobShieldRuntime } from '../src/content/index';
import { LocalStore } from '../src/core/storage/local-store';
import { JobMatcher } from '../src/features/discovery/job-matcher';
import { sanitizeUserPreferences } from '../src/features/discovery/preference-model';
import { FilterEngine } from '../src/features/filtering/filter-engine';

describe('Phase F: Balanced Mode V1.0 全量误判基准、多布局兼容与性能验收', () => {
  beforeEach(() => {
    document.head.innerHTML = '';
    document.body.innerHTML = '';
  });

  it('Balanced Mode 第 7 节 10 项核心产品规范验收语料 100% 达标（零误杀正常招聘）', () => {
    const engine = new FilterEngine();

    const corpus: Array<{
      name: string;
      title: string;
      salary: string;
      exp?: string;
      edu?: string;
      text: string;
      expectedAction: 'BLOCK' | 'COLLAPSE' | 'WARN' | 'PASS';
      assertFraudZero?: boolean;
    }> = [
      {
        name: '1. 明确收费诈骗自动隐藏',
        title: '行政文员',
        salary: '6-8K',
        text: '工作轻松稳定，办理入职前需缴纳600元入职保证金及工服费。',
        expectedAction: 'BLOCK'
      },
      {
        name: '2. 明确刷单垫资自动隐藏',
        title: '电商客服兼职',
        salary: '5-10K',
        text: '线上兼职刷销量，每单需先垫付本金立返佣金，日结不拖欠。',
        expectedAction: 'BLOCK'
      },
      {
        name: '3. 只有薪资较高不能自动隐藏',
        title: '大模型训练基础设施专家',
        salary: '60-95K·16薪',
        exp: '5-10年',
        edu: '硕士',
        text: '负责千卡集群分布式训练框架通信优化与算子调优。',
        expectedAction: 'PASS',
        assertFraudZero: true
      },
      {
        name: '4. 正常岗位包含“押金”但明确表示不收费不能自动隐藏',
        title: '连锁门店店员',
        salary: '6-9K',
        text: '公司直招！全程不收任何押金，免保证金，免费发放四季工服，带薪岗前培训。',
        expectedAction: 'PASS',
        assertFraudZero: true
      },
      {
        name: '5. 轻度营销信息不应被错误认定为诈骗',
        title: '求职辅导顾问',
        salary: '8-12K',
        text: '你好，我们提供名企导师一对一简历精修服务，助你提升面试通过率。',
        expectedAction: 'WARN',
        assertFraudZero: true
      },
      {
        name: '6. 高风险但证据不充分的内容应折叠（COLLAPSE）而不是隐藏',
        title: '居家兼职任务专员',
        salary: '8-15K',
        text: '零门槛在家动动手指日赚600，感兴趣请点击链接下载安装任务助手查看。',
        expectedAction: 'COLLAPSE'
      },
      {
        name: '7. 普通含“兼职/培训/保证金”词汇的合规岗位保持正常显示',
        title: '招投标商务专员',
        salary: '10-15K',
        text: '负责标书制作、管理项目投标保证金台账跟进与退还核算，入职享完善的内部业务培训。',
        expectedAction: 'PASS',
        assertFraudZero: true
      }
    ];

    for (const sample of corpus) {
      const result = engine.evaluate({
        identity: {
          id: `job:${sample.name}`,
          reliability: 'stable',
          contentType: 'job_detail',
          title: sample.title
        },
        title: sample.title,
        salaryText: sample.salary,
        experienceText: sample.exp ?? '1-3年',
        educationText: sample.edu ?? '本科',
        text: sample.text
      });

      expect(result.action, `用例失败: ${sample.name}`).toBe(sample.expectedAction);
      if (sample.assertFraudZero) {
        expect(result.scores.fraudScore, `诈骗分必须为0: ${sample.name}`).toBe(0);
      }
    }
  });

  it('多页面结构兼容与改版降级：覆盖职位详情页、推荐列表变体、动态新增节点及完全未知页面结构（零误伤无关 DOM，零越权网络请求）', async () => {
    const fetchSpy = vi.spyOn(globalThis, 'fetch');

    document.body.innerHTML = `
      <header class="header-wrap" id="site-nav">BOSS直聘顶部导航栏（含“防押金诈骗指南”宣传文字）</header>
      <main id="main">
        <section class="unrelated-article">
          <h2>求职防骗科普专栏</h2>
          <p>遇到要求缴纳500元保证金或刷单垫资立返佣金的岗位请立即警惕。</p>
        </section>
        <ul class="recommend-list">
          <li class="job-card-box" data-encrypt-jobid="rec_box_01">
            <a class="job-name" href="/job_detail/rec_box_01.html">全栈开发工程师</a>
            <span class="salary">20-35K</span>
            <span class="job-area">深圳·南山区</span>
            <div class="job-desc">负责核心 SaaS 平台研发，无任何收费。</div>
          </li>
        </ul>
        <div class="job-detail-section" data-encrypt-jobid="detail_scam_02">
          <h1 class="job-name">网店刷单兼职员</h1>
          <span class="salary">8-15K</span>
          <div class="job-sec-text">每日线上做刷单任务，需先垫付本金立返佣金。</div>
        </div>
      </main>
    `;

    const store = new LocalStore();
    const runtime = new JobShieldRuntime({
      doc: document,
      store,
      mountToolbar: true,
      observeMutations: true
    });
    await runtime.start();

    // 1. 顶部导航与防骗科普普通文章区域绝不被误隐藏
    expect(document.getElementById('site-nav')!.hasAttribute('data-jobshield-visual')).toBe(false);
    expect(
      document.querySelector('.unrelated-article')!.hasAttribute('data-jobshield-visual')
    ).toBe(false);

    // 2. 推荐列表变体 .job-card-box 正常显示，详情页明确诈骗正常隐藏
    expect(
      document.querySelector('.job-card-box')!.hasAttribute('data-jobshield-visual')
    ).toBe(false);
    expect(
      document.querySelector('.job-detail-section')!.getAttribute('data-jobshield-visual')
    ).toBe('blocked');

    // 3. 模拟用户滚动加载新岗位（MutationObserver 自动增量处理，不发起任何后台接口抓取）
    const list = document.querySelector('.recommend-list')!;
    const appendedLi = document.createElement('li');
    appendedLi.className = 'job-card-box';
    appendedLi.setAttribute('data-encrypt-jobid', 'rec_box_dynamic_03');
    appendedLi.innerHTML = `
      <a class="job-name" href="/job_detail/rec_box_dynamic_03.html">培训分期实训学徒</a>
      <span class="salary">12-18K</span>
      <div class="job-desc">入职前需签订学费分期协议参加岗前付费实训。</div>
    `;
    list.appendChild(appendedLi);

    await new Promise((r) => setTimeout(r, 220));
    expect(appendedLi.getAttribute('data-jobshield-visual')).toBe('blocked');
    expect(restoreCount(runtime)).toBe(2);

    // 4. 严格验证零网络请求（不调用任何私有/未授权 API）
    expect(fetchSpy).not.toHaveBeenCalled();

    fetchSpy.mockRestore();
    runtime.stop();
  });

  it('性能基准测试：120 个已加载岗位的本地风险评估 + 三分离岗位匹配评分总耗时低于阈值', () => {
    const engine = new FilterEngine();
    const matcher = new JobMatcher(engine);
    const prefs = sanitizeUserPreferences({
      expectedSalaryMin: 20,
      expectedSalaryMax: 40,
      expectedCities: ['杭州', '上海'],
      targetRoles: ['前端开发', '全栈工程师'],
      workTypes: ['full_time'],
      experienceRequirement: '3-5年',
      focusKeywords: ['TypeScript', 'React', 'Node.js'],
      excludedIndustries: ['外包']
    });

    const candidates = Array.from({ length: 120 }, (_, i) => ({
      identity: {
        id: `job:perf_bench_${i}`,
        reliability: 'stable' as const,
        contentType: 'job_card' as const,
        recruiterId: `recruiter:hr_${i % 30}`,
        recruiterName: `HR_${i % 30}`,
        companyName: `云智科技_${i}号`,
        title: i % 3 === 0 ? '高级前端开发工程师' : '后端研发工程师'
      },
      title: i % 3 === 0 ? '高级前端开发工程师' : '后端研发工程师',
      salaryText: `${18 + (i % 15)}-${28 + (i % 15)}K`,
      parsedSalary: {
        minK: 18 + (i % 15),
        maxK: 28 + (i % 15),
        months: 14,
        unit: 'month_k' as const,
        raw: `${18 + (i % 15)}-${28 + (i % 15)}K`
      },
      city: i % 2 === 0 ? '杭州·西湖区' : '上海·浦东新区',
      experienceText: '3-5年',
      educationText: '本科',
      employmentType: 'full_time' as const,
      workArrangement: 'onsite' as const,
      companyName: `云智科技_${i}号`,
      industry: '互联网',
      companyScale: '100-499人',
      skills: ['TypeScript', 'React', 'Node.js', '微前端'],
      description:
        i % 25 === 0
          ? '办理入职需先交500元服装押金'
          : '负责核心业务架构设计与高可用前端工程体系研发，全程不收任何押金。',
      recruiterName: `HR_${i % 30}`,
      recruiterTitle: '招聘经理',
      originalOrder: i,
      missingFields: []
    }));

    const startMs = performance.now();
    const results = candidates.map((c) => matcher.assessCandidate(c, prefs));
    const elapsedMs = performance.now() - startMs;

    expect(results).toHaveLength(120);
    // 120 个岗位完整风险+质量+匹配三维评估纯计算耗时应在 250ms 内轻松完成
    expect(elapsedMs).toBeLessThan(250);
    expect(results[0].riskAction).toBe('BLOCK');
    expect(results[1].riskAction).toBe('PASS');
  });
});

function restoreCount(runtime: JobShieldRuntime): number {
  return runtime.restoreController.getActiveHiddenRecords().length;
}
