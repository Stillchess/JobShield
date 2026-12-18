import { beforeEach, describe, expect, it } from 'vitest';
import { JobShieldRuntime } from '../src/content/index';
import { LocalStore } from '../src/core/storage/local-store';
import { HideController } from '../src/features/filtering/hide-controller';
import { RestoreController } from '../src/features/filtering/restore-controller';
import { WhitelistManager } from '../src/features/filtering/whitelist';
import { mountControlPanel } from '../src/ui/panel/panel-app';

describe('Phase E: 本地无损岗位排序、严格真实可见数据边界与三大 UI 功能区联动', () => {
  beforeEach(() => {
    document.head.innerHTML = '';
    document.body.innerHTML = '';
  });

  it('4种本地排序方式仅通过无损 CSS order 改变视觉顺序，不篡改平台原始 DOM 顺序或文本，且诈骗岗位始终置底并拦截', async () => {
    document.body.innerHTML = `
      <ul class="job-list-wrapper" id="boss-list">
        <li class="job-card-wrapper" id="card-low-match" data-encrypt-jobid="job_1">
          <a class="job-name" href="/job_detail/job_1.html">Java 开发工程师</a>
          <span class="salary">12-18K</span>
          <span class="job-area">北京</span>
          <ul class="tag-list"><li>1-3年</li><li>Java</li></ul>
          <div class="company-name"><a>北方软件公司</a></div>
          <div class="job-desc">负责传统后台维护。</div>
        </li>
        <li class="job-card-wrapper" id="card-scam" data-encrypt-jobid="job_2">
          <a class="job-name" href="/job_detail/job_2.html">高级前端开发（远程高薪）</a>
          <span class="salary">35-50K</span>
          <span class="job-area">杭州·西湖区</span>
          <ul class="tag-list"><li>3-5年</li><li>TypeScript</li><li>React</li></ul>
          <div class="company-name"><a>某兼职平台</a></div>
          <div class="job-desc">入职前需缴纳900元设备保证金，刷单垫资返利。</div>
        </li>
        <li class="job-card-wrapper" id="card-best-gem" data-encrypt-jobid="job_3">
          <a class="job-name" href="/job_detail/job_3.html">资深前端工程师（全职）</a>
          <span class="salary">25-35K·15薪</span>
          <span class="job-area">杭州·滨江区</span>
          <ul class="tag-list"><li>3-5年</li><li>本科</li><li>TypeScript</li><li>React</li><li>工程化</li></ul>
          <div class="company-name"><a>杭州云脉科技</a></div>
          <ul class="company-tag-list"><li>云计算</li><li>100-499人</li></ul>
          <div class="info-public">林女士 HRD</div>
          <div class="job-desc">负责云控制台核心架构设计与性能调优，双休五险一金全额。</div>
        </li>
      </ul>
    `;

    const listEl = document.getElementById('boss-list')!;
    const cardLow = document.getElementById('card-low-match')!;
    const cardScam = document.getElementById('card-scam')!;
    const cardGem = document.getElementById('card-best-gem')!;
    const originalTitleSnapshot = cardGem.querySelector('.job-name')!.textContent;

    const store = new LocalStore();
    await store.updateUserPreferences({
      expectedSalaryMin: 22,
      expectedSalaryMax: 38,
      expectedCities: ['杭州'],
      targetRoles: ['前端工程师'],
      focusKeywords: ['TypeScript', 'React']
    });

    const runtime = new JobShieldRuntime({
      doc: document,
      store,
      mountToolbar: true,
      observeMutations: false
    });
    await runtime.start();

    // 1. 验证高匹配但命中诈骗的 card-scam 依然被自动 BLOCK 隐藏
    expect(cardScam.getAttribute('data-jobshield-visual')).toBe('blocked');

    // 2. 切换为“匹配度优先”排序 -> 原本排在列表最后的优质岗位 card-best-gem 视觉排序跃居第 1（order = "0"），诈骗岗位排最后（order = "2"）
    await store.updateDiscoveryState({ sortMode: 'match_first' });
    await new Promise((r) => setTimeout(r, 10));

    expect(cardGem.style.order).toBe('0');
    expect(cardLow.style.order).toBe('1');
    expect(cardScam.style.order).toBe('2');

    // 验证平台原始 DOM 节点物理顺序与原始招聘文本分毫未改，且绝未插入任何虚假岗位卡片
    expect(Array.from(listEl.children)).toEqual([cardLow, cardScam, cardGem]);
    expect(cardGem.querySelector('.job-name')!.textContent).toBe(originalTitleSnapshot);
    expect(listEl.querySelectorAll('li.job-card-wrapper')).toHaveLength(3);

    // 3. 切换为“岗位信息质量优先”排序 -> 披露最完整的 card-best-gem 仍排第 1
    await store.updateDiscoveryState({ sortMode: 'quality_first' });
    await new Promise((r) => setTimeout(r, 10));
    expect(cardGem.style.order).toBe('0');

    // 4. 切换为“低风险优先”排序 -> 无风险岗位在前，BLOCK 诈骗岗位在最后
    await store.updateDiscoveryState({ sortMode: 'low_risk_first' });
    await new Promise((r) => setTimeout(r, 10));
    expect(Number(cardGem.style.order)).toBeLessThan(Number(cardScam.style.order));

    // 5. 切回“平台原始顺序” -> CSS order 与 flex 类彻底移除，100% 恢复初始状态
    await store.updateDiscoveryState({ sortMode: 'platform_default' });
    await new Promise((r) => setTimeout(r, 10));
    expect(cardGem.style.order).toBe('');
    expect(listEl.classList.contains('jobshield-flex-sortable-list')).toBe(false);

    runtime.stop();
  });

  it('控制面板三大功能区完整展示所有必需信息，且无可见岗位数据时明确说明无法获取而不虚构岗位', async () => {
    document.body.innerHTML = `<div id="control-center"></div>`;
    const root = document.getElementById('control-center')!;

    const store = new LocalStore();
    const wl = new WhitelistManager(store);
    const hide = new HideController();
    const restore = new RestoreController(store, hide, wl);

    // 模拟当目标岗位未出现在当前页面/未连接 BOSS 页面时打开第 3 个功能区
    const panel = mountControlPanel(root, {
      store,
      restoreController: restore,
      whitelistManager: wl,
      getAssessments: () => ({ connected: false, items: [] })
    });

    // 功能区 1：自动拦截设置
    expect(root.querySelector('[data-testid="auto-filter-status-text"]')?.textContent).toContain(
      '自动拦截运行中'
    );

    // 切换到功能区 2：已隐藏内容管理
    await panel.switchTab('hidden-records');
    expect(root.querySelector('[data-testid="hidden-count-value"]')?.textContent).toBe('0');
    expect(
      root.querySelector('[data-testid="whitelist-safety-disclaimer"]')?.textContent
    ).toContain('不代表');

    // 切换到功能区 3：优质岗位发现与排序
    await panel.switchTab('job-discovery');
    const separationText =
      root.querySelector('[data-testid="discovery-separation-notice"]')?.textContent ?? '';
    expect(separationText).toContain('岗位匹配度');
    expect(separationText).toContain('信息完整质量');
    expect(separationText).toContain('风险评估');

    const unavailableText =
      root.querySelector('[data-testid="discovery-unavailable-notice"]')?.textContent ?? '';
    expect(unavailableText).toContain('无法获取');
    expect(root.querySelectorAll('.js-discovery-card')).toHaveLength(0);
  });
});
