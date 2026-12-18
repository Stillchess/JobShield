import { beforeEach, describe, expect, it } from 'vitest';
import { scanBossDomTargets } from '../src/core/dom/boss-adapter';
import { FilterEngine } from '../src/features/filtering/filter-engine';
import { HideController } from '../src/features/filtering/hide-controller';
import { FILTER_HOST_ATTR } from '../src/ui/content/inline-widgets';

describe('Phase B: BOSS 直聘 DOM 安全适配与无损可恢复视觉隐藏机制', () => {
  beforeEach(() => {
    document.head.innerHTML = '';
    document.body.innerHTML = '';
  });

  it('高危诈骗岗位自动隐藏（BLOCK）时不移除原始 DOM 子节点，且点击恢复后 100% 还原', () => {
    document.body.innerHTML = `
      <ul class="job-list-wrapper">
        <li class="job-card-wrapper" data-encrypt-jobid="enc_scam_9981">
          <div class="job-card-body">
            <a class="job-name" href="/job_detail/enc_scam_9981.html">商城兼职操作员</a>
            <span class="salary">8-12K</span>
            <div class="company-name"><a href="/gongsi/c1.html">某电子商务中心</a></div>
            <div class="info-public">李先生</div>
          </div>
          <div class="job-card-footer">
            <div class="info-desc">线上刷单冲销量，需先垫付本金立返佣金，日结。</div>
          </div>
        </li>
      </ul>
    `;

    const originalBodyEl = document.querySelector('.job-card-body')!;
    const originalFooterEl = document.querySelector('.job-card-footer')!;

    const engine = new FilterEngine();
    const hideController = new HideController();
    const targets = scanBossDomTargets(document);

    expect(targets).toHaveLength(1);
    const { element, evaluationInput } = targets[0];
    expect(evaluationInput.identity.id).toBe('job:enc_scam_9981');
    expect(evaluationInput.identity.reliability).toBe('stable');

    const result = engine.evaluate(evaluationInput);
    expect(result.action).toBe('BLOCK');

    hideController.applyDecision(element, evaluationInput.identity, result, evaluationInput.text);

    // 验证状态属性已挂载，且原始子节点仍在原父节点中未被删除或移动包裹
    expect(element.getAttribute('data-jobshield-visual')).toBe('blocked');
    expect(element.contains(originalBodyEl)).toBe(true);
    expect(element.contains(originalFooterEl)).toBe(true);
    expect(originalBodyEl.parentElement).toBe(element);

    // 验证 Shadow DOM 恢复按钮可正常点击并完整撤销隐藏状态
    const shadowHost = element.querySelector(`[${FILTER_HOST_ATTR}="true"]`) as HTMLElement;
    expect(shadowHost).not.toBeNull();
    const restoreBtn = shadowHost.shadowRoot?.querySelector<HTMLButtonElement>(
      'button[data-action="restore"]'
    );
    expect(restoreBtn).not.toBeNull();
    restoreBtn!.click();

    expect(element.hasAttribute('data-jobshield-visual')).toBe(false);
    expect(element.querySelector(`[${FILTER_HOST_ATTR}="true"]`)).toBeNull();
    expect(element.children.length).toBe(2);
    expect(element.contains(originalBodyEl)).toBe(true);
    expect(element.contains(originalFooterEl)).toBe(true);
  });

  it('COLLAPSE 状态支持通过 Shadow DOM 按钮展开查看原内容与再次收起', () => {
    document.body.innerHTML = `
      <li class="job-card-wrapper" data-encrypt-jobid="enc_collapse_772">
        <a class="job-name" href="/job_detail/enc_collapse_772.html">居家线上推广助理</a>
        <span class="salary">10-15K</span>
        <div class="company-name">某文化传媒公司</div>
        <div class="info-public">张经理</div>
        <div class="job-desc">零门槛一部手机即可日赚600，感兴趣请下载指定APP签到领任务。</div>
      </li>
    `;

    const engine = new FilterEngine();
    const hideController = new HideController();
    const [target] = scanBossDomTargets(document);
    const result = engine.evaluate(target.evaluationInput);

    expect(result.action).toBe('COLLAPSE');
    hideController.applyDecision(
      target.element,
      target.evaluationInput.identity,
      result,
      target.evaluationInput.text
    );

    expect(target.element.getAttribute('data-jobshield-visual')).toBe('collapsed');
    expect(target.element.hasAttribute('data-jobshield-expanded')).toBe(false);

    // 点击展开
    let host = target.element.querySelector(`[${FILTER_HOST_ATTR}="true"]`) as HTMLElement;
    const expandBtn = host.shadowRoot!.querySelector<HTMLButtonElement>(
      'button[data-action="toggle-expand"]'
    )!;
    expandBtn.click();
    expect(target.element.getAttribute('data-jobshield-expanded')).toBe('true');

    // 再次点击收起
    host = target.element.querySelector(`[${FILTER_HOST_ATTR}="true"]`) as HTMLElement;
    const collapseAgainBtn = host.shadowRoot!.querySelector<HTMLButtonElement>(
      'button[data-action="toggle-expand"]'
    )!;
    expect(collapseAgainBtn.textContent).toContain('收起');
    collapseAgainBtn.click();
    expect(target.element.hasAttribute('data-jobshield-expanded')).toBe(false);
  });

  it('页面局部更新重复扫描时具备幂等性，不会造成重复隐藏或重复注入提示节点', () => {
    document.body.innerHTML = `
      <li class="job-card-wrapper" data-encrypt-jobid="enc_idempotent_01">
        <a class="job-name" href="/job_detail/enc_idempotent_01.html">录入员</a>
        <span class="salary">5-8K</span>
        <div class="job-desc">入职前需缴纳300元建档费与工牌押金。</div>
      </li>
    `;

    const engine = new FilterEngine();
    let hiddenCallbackCount = 0;
    const hideController = new HideController({
      onHiddenApplied: () => {
        hiddenCallbackCount++;
      }
    });

    // 模拟 MutationObserver 连续触发 4 次扫描
    for (let i = 0; i < 4; i++) {
      const [target] = scanBossDomTargets(document);
      const res = engine.evaluate(target.evaluationInput);
      const outcome = hideController.applyDecision(
        target.element,
        target.evaluationInput.identity,
        res,
        target.evaluationInput.text
      );
      if (i === 0) {
        expect(outcome.changed).toBe(true);
      } else {
        expect(outcome.changed).toBe(false);
      }
    }

    expect(hiddenCallbackCount).toBe(1);
    expect(document.querySelectorAll(`[${FILTER_HOST_ATTR}="true"]`)).toHaveLength(1);
  });

  it('拒绝不稳定数字下标充当稳定 ID，且未知 DOM 子结构安全降级绝不误隐藏', () => {
    document.body.innerHTML = `
      <div class="job-card-wrapper" data-jobid="0">
        <div class="unknown-new-version-node">入职需缴纳500元保证金，刷单垫资返佣。</div>
      </div>
      <div class="job-card-wrapper" data-jobid="2">
        <span class="job-name">兼职刷单员</span>
        <div class="job-desc">先垫付本金立返佣金</div>
      </div>
    `;

    const engine = new FilterEngine();
    const hideController = new HideController();
    const targets = scanBossDomTargets(document);
    expect(targets).toHaveLength(2);

    // 卡片 1：无任何已知标题/薪资子结构（domStructureCertain = false），安全降级为 WARN 而非 BLOCK
    const t1 = targets[0];
    expect(t1.evaluationInput.identity.id).toBeNull();
    expect(t1.evaluationInput.identity.reliability).toBe('ephemeral');
    expect(t1.evaluationInput.domStructureCertain).toBe(false);
    const res1 = engine.evaluate(t1.evaluationInput);
    expect(res1.action).toBe('WARN');
    hideController.applyDecision(t1.element, t1.evaluationInput.identity, res1, t1.evaluationInput.text);
    expect(t1.element.getAttribute('data-jobshield-visual')).toBe('warn');

    // 卡片 2：结构明确但 data-jobid="2" 属于纯数字下标被拒绝为稳定 ID，降级为可展开 COLLAPSE
    const t2 = targets[1];
    expect(t2.evaluationInput.identity.id).toBeNull();
    expect(t2.evaluationInput.identity.reliability).toBe('ephemeral');
    expect(t2.evaluationInput.domStructureCertain).toBe(true);
    const res2 = engine.evaluate(t2.evaluationInput);
    expect(res2.action).toBe('COLLAPSE');
  });

  it('外层包含多张卡片的父容器与用户本人发送的聊天消息绝不会被误捕获或隐藏', () => {
    document.body.innerHTML = `
      <div class="job-card-wrapper" id="accidental-outer-wrapper">
        <li class="job-card-wrapper" data-encrypt-jobid="job_safe_a">
          <span class="job-name">后端开发工程师</span>
          <span class="salary">20-35K</span>
        </li>
        <li class="job-card-wrapper" data-encrypt-jobid="job_safe_b">
          <span class="job-name">测试开发工程师</span>
          <span class="salary">18-28K</span>
        </li>
      </div>
      <div class="chat-conversation" data-recruiter-id="boss_88">
        <div class="message-item item-myself" data-mid="self_1">
          <p class="text">请问你们入职需要缴纳500元押金吗？</p>
        </div>
        <div class="message-item item-friend" data-mid="friend_2">
          <p class="text">您好，我们全程不收任何押金，五险一金正常缴纳。</p>
        </div>
      </div>
    `;

    const targets = scanBossDomTargets(document);
    // accidental-outer-wrapper (含2张子卡片) 和 item-myself (求职者自身发言) 均被安全排除
    expect(targets.map((t) => t.evaluationInput.identity.id)).toEqual([
      'job:job_safe_a',
      'job:job_safe_b',
      'msg:friend_2'
    ]);
  });
});
