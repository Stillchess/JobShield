import { beforeEach, describe, expect, it } from 'vitest';
import { scanBossDomTargets } from '../src/core/dom/boss-adapter';
import { LocalStore } from '../src/core/storage/local-store';
import { FilterEngine } from '../src/features/filtering/filter-engine';
import { HideController } from '../src/features/filtering/hide-controller';
import { RestoreController } from '../src/features/filtering/restore-controller';
import { WhitelistManager } from '../src/features/filtering/whitelist';
import { renderFilterSettingsTab } from '../src/ui/panel/tab-filter-settings';
import { renderHiddenRecordsTab } from '../src/ui/panel/tab-hidden-records';

describe('Phase C: 隐藏记录持久化、单条与批量恢复、白名单与用户控制面板', () => {
  beforeEach(() => {
    document.head.innerHTML = '';
    document.body.innerHTML = '';
  });

  it('隐藏记录仅将稳定标识写入长期存储，会话临时项不污染持久化存储但仍可在当前页找回与恢复', async () => {
    document.body.innerHTML = `
      <div id="page">
        <li class="job-card-wrapper" data-encrypt-jobid="enc_stable_101" data-boss-id="boss_scam_1">
          <a class="job-name" href="/job_detail/enc_stable_101.html">仓库分拣员</a>
          <span class="salary">6-9K</span>
          <div class="job-desc">入职前需缴纳500元服装押金。</div>
        </li>
        <li class="job-card-wrapper" data-jobid="0">
          <span class="job-name">无稳定ID兼职</span>
          <span class="salary">5-8K</span>
          <div class="job-desc">刷单垫资立返本佣。</div>
        </li>
      </div>
    `;

    const store = new LocalStore();
    const whitelist = new WhitelistManager(store);
    const hideController = new HideController();
    const restoreController = new RestoreController(store, hideController, whitelist);
    const engine = new FilterEngine();

    const targets = scanBossDomTargets(document);
    expect(targets).toHaveLength(2);

    for (const t of targets) {
      const res = engine.evaluate(t.evaluationInput);
      hideController.applyDecision(t.element, t.evaluationInput.identity, res, t.evaluationInput.text);
      await restoreController.recordHiddenItem(t.evaluationInput.identity, res);
    }

    // 长期持久化存储中只有具有稳定 ID 的第 1 条，绝不将 data-jobid="0" 写入长期存储
    expect(store.getHiddenRecords()).toHaveLength(1);
    expect(store.getHiddenRecords()[0].contentId).toBe('job:enc_stable_101');

    // 但当前页活动隐藏列表中两条都能看到，确保用户始终能找回任何被插件隐藏/折叠的内容
    const activeAll = restoreController.getActiveHiddenRecords();
    expect(activeAll).toHaveLength(2);
  });

  it('支持在已隐藏内容管理 UI 中勾选执行批量恢复，且恢复后再次扫描不会被重新隐藏', async () => {
    document.body.innerHTML = `
      <ul class="job-list-wrapper">
        <li class="job-card-wrapper" data-encrypt-jobid="enc_batch_1">
          <a class="job-name" href="/job_detail/enc_batch_1.html">兼职任务员A</a>
          <span class="salary">6-8K</span>
          <div class="job-desc">需先交300元入职押金。</div>
        </li>
        <li class="job-card-wrapper" data-encrypt-jobid="enc_batch_2">
          <a class="job-name" href="/job_detail/enc_batch_2.html">兼职任务员B</a>
          <span class="salary">7-9K</span>
          <div class="job-desc">网络刷单先垫付本金立返佣金。</div>
        </li>
        <li class="job-card-wrapper" data-encrypt-jobid="enc_batch_3">
          <a class="job-name" href="/job_detail/enc_batch_3.html">实训生C</a>
          <span class="salary">8-12K</span>
          <div class="job-desc">岗前需签署学费分期协议参加实训。</div>
        </li>
      </ul>
      <div id="panel-root"></div>
    `;

    const store = new LocalStore();
    const whitelist = new WhitelistManager(store);
    const hideController = new HideController();
    const restoreController = new RestoreController(store, hideController, whitelist);
    const engine = new FilterEngine();

    const targets = scanBossDomTargets(document);
    for (const t of targets) {
      const res = engine.evaluate(t.evaluationInput);
      hideController.applyDecision(t.element, t.evaluationInput.identity, res, t.evaluationInput.text);
      await restoreController.recordHiddenItem(t.evaluationInput.identity, res);
    }

    expect(restoreController.getActiveHiddenRecords()).toHaveLength(3);

    const panelRoot = document.getElementById('panel-root')!;
    const rerenderPanel = () =>
      renderHiddenRecordsTab(panelRoot, store, restoreController, whitelist);
    store.subscribe(() => rerenderPanel());
    rerenderPanel();

    expect(panelRoot.querySelector('[data-testid="hidden-count-value"]')?.textContent).toBe('3');

    // 勾选第 1 条和第 2 条，不勾选第 3 条，点击“批量恢复选定内容”
    const cb1 = panelRoot.querySelector<HTMLInputElement>(
      '[data-testid="select-record-job:enc_batch_1"]'
    )!;
    const cb2 = panelRoot.querySelector<HTMLInputElement>(
      '[data-testid="select-record-job:enc_batch_2"]'
    )!;
    cb1.checked = true;
    cb1.dispatchEvent(new Event('change'));
    cb2.checked = true;
    cb2.dispatchEvent(new Event('change'));

    const batchBtn = panelRoot.querySelector<HTMLButtonElement>(
      '[data-testid="batch-restore-btn"]'
    )!;
    batchBtn.click();

    await new Promise((r) => setTimeout(r, 10));

    // 第 1、2 张卡片已恢复原始显示，第 3 张保持隐藏
    expect(targets[0].element.hasAttribute('data-jobshield-visual')).toBe(false);
    expect(targets[1].element.hasAttribute('data-jobshield-visual')).toBe(false);
    expect(targets[2].element.getAttribute('data-jobshield-visual')).toBe('blocked');
    expect(panelRoot.querySelector('[data-testid="hidden-count-value"]')?.textContent).toBe('1');

    // 再次触发页面扫描，已手动恢复的卡片不会被重新隐藏
    const reEval1 = engine.evaluate(targets[0].evaluationInput, {
      isManuallyRestored: restoreController.isManuallyRestored(targets[0].evaluationInput.identity)
    });
    expect(reEval1.action).toBe('PASS');
    expect(reEval1.bypassedBy).toBe('manually_restored');
  });

  it('招聘者白名单优先级高于普通过滤规则，且 UI 强制展示“不代表安全认证”警示', async () => {
    document.body.innerHTML = `
      <li class="job-card-wrapper" data-encrypt-jobid="enc_wl_1" data-boss-id="boss_vip_77">
        <a class="job-name" href="/job_detail/enc_wl_1.html">特邀运营专员</a>
        <span class="salary">10-15K</span>
        <div class="info-public">赵主管</div>
        <div class="job-desc">入职前需缴纳200元工服押金。</div>
      </li>
      <div id="panel-hidden"></div>
    `;

    const store = new LocalStore();
    const whitelist = new WhitelistManager(store);
    const hideController = new HideController();
    const restoreController = new RestoreController(store, hideController, whitelist);
    const engine = new FilterEngine();

    const [target] = scanBossDomTargets(document);
    const firstEval = engine.evaluate(target.evaluationInput, {
      isWhitelisted: whitelist.isWhitelisted(target.evaluationInput.identity)
    });
    expect(firstEval.action).toBe('BLOCK');
    hideController.applyDecision(target.element, target.evaluationInput.identity, firstEval, target.evaluationInput.text);
    await restoreController.recordHiddenItem(target.evaluationInput.identity, firstEval);

    // 将招聘者加入白名单并联动恢复
    await restoreController.whitelistRecruiterAndRestore('recruiter:boss_vip_77', '赵主管');

    expect(target.element.hasAttribute('data-jobshield-visual')).toBe(false);
    expect(whitelist.isWhitelisted(target.evaluationInput.identity)).toBe(true);

    const secondEval = engine.evaluate(target.evaluationInput, {
      isWhitelisted: whitelist.isWhitelisted(target.evaluationInput.identity)
    });
    expect(secondEval.action).toBe('PASS');
    expect(secondEval.bypassedBy).toBe('whitelist');

    // 验证管理面板明确渲染安全免责声明
    const panelHidden = document.getElementById('panel-hidden')!;
    renderHiddenRecordsTab(panelHidden, store, restoreController, whitelist);
    const disclaimerText =
      panelHidden.querySelector('[data-testid="whitelist-safety-disclaimer"]')?.textContent ?? '';
    expect(disclaimerText).toContain('不代表');
    expect(disclaimerText).toContain('安全认证');
  });

  it('自动拦截设置面板支持即时暂停自动拦截与忽略指定规则', async () => {
    document.body.innerHTML = `<div id="settings-tab"></div>`;
    const store = new LocalStore();
    const engine = new FilterEngine();
    const settingsContainer = document.getElementById('settings-tab')!;

    store.subscribe(() => renderFilterSettingsTab(settingsContainer, store));
    renderFilterSettingsTab(settingsContainer, store);

    // 1. 点击“忽略规则”忽略押金收费规则
    const ignoreDepositBtn = settingsContainer.querySelector<HTMLButtonElement>(
      '[data-testid="toggle-rule-FRAUD_FEE_DEPOSIT"]'
    )!;
    ignoreDepositBtn.click();
    await new Promise((r) => setTimeout(r, 10));

    expect(store.getFilterSettings().ignoredRuleIds).toContain('FRAUD_FEE_DEPOSIT');

    // 2. 点击“暂停自动拦截”立即生效
    const pauseBtn = settingsContainer.querySelector<HTMLButtonElement>(
      '[data-testid="toggle-master-enabled"]'
    )!;
    pauseBtn.click();
    await new Promise((r) => setTimeout(r, 10));

    expect(store.getFilterSettings().enabled).toBe(false);
    expect(
      settingsContainer.querySelector('[data-testid="auto-filter-status-text"]')?.textContent
    ).toContain('已暂停');

    const pausedEval = engine.evaluate(
      {
        identity: { id: 'job:test_pause', reliability: 'stable', contentType: 'job_card' },
        text: '网络刷单先垫付本金立返佣金'
      },
      { settings: store.getFilterSettings() }
    );
    expect(pausedEval.action).toBe('PASS');
    expect(pausedEval.bypassedBy).toBe('paused');
  });
});
