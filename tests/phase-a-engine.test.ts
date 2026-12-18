import { describe, expect, it } from 'vitest';
import { FilterEngine } from '../src/features/filtering/filter-engine';
import {
  DEFAULT_FILTER_SETTINGS,
  createDefaultFilterSettings
} from '../src/features/filtering/filter-settings';
import type { ContentIdentity, EvaluationInput } from '../src/types/risk';

function makeIdentity(
  overrides?: Partial<ContentIdentity>
): ContentIdentity {
  return {
    id: 'job_encrypt_abc123',
    reliability: 'stable',
    contentType: 'job_detail',
    recruiterId: 'recruiter_001',
    recruiterName: '王女士',
    companyName: '示例科技有限公司',
    title: '前端开发工程师',
    ...overrides
  };
}

function makeInput(
  text: string,
  overrides?: Partial<EvaluationInput>
): EvaluationInput {
  return {
    identity: makeIdentity(overrides?.identity),
    title: '前端开发工程师',
    salaryText: '18-28K',
    experienceText: '3-5年',
    educationText: '本科',
    companyName: '示例科技有限公司',
    locationText: '杭州·西湖区',
    text,
    ...overrides
  };
}

describe('Phase A: Balanced Mode 默认配置与四维独立识别规则引擎', () => {
  it('默认配置严格符合 Balanced Mode V1.0 产品规范', () => {
    expect(DEFAULT_FILTER_SETTINGS.filterMode).toBe('balanced');
    expect(DEFAULT_FILTER_SETTINGS.enabled).toBe(true);
    expect(DEFAULT_FILTER_SETTINGS.autoBlockConfirmedScams).toBe(true);
    expect(DEFAULT_FILTER_SETTINGS.autoCollapseHighRisk).toBe(true);
    expect(DEFAULT_FILTER_SETTINGS.showWarnings).toBe(true);
    expect(DEFAULT_FILTER_SETTINGS.preserveOriginalContent).toBe(true);
    expect(DEFAULT_FILTER_SETTINGS.allowRestore).toBe(true);
    expect(DEFAULT_FILTER_SETTINGS.localProcessingOnly).toBe(true);
  });

  it('明确要求缴纳押金/保证金/服装费的高危诈骗信息应自动判定为 BLOCK', () => {
    const engine = new FilterEngine();
    const res1 = engine.evaluate(
      makeInput('岗位要求简单，办理入职前需缴纳500元工服押金，做满三个月退还。')
    );
    expect(res1.action).toBe('BLOCK');
    expect(res1.riskLevel).toBe('CRITICAL');
    expect(res1.scores.fraudScore).toBeGreaterThanOrEqual(85);
    expect(res1.scores.harassmentScore).toBe(0);

    const res2 = engine.evaluate(
      makeInput('仓库理货员直招，设备保证金：800元，当天安排宿舍。')
    );
    expect(res2.action).toBe('BLOCK');
    expect(res2.evidences.some((e) => e.ruleId === 'FRAUD_FEE_DEPOSIT')).toBe(true);
  });

  it('明确刷单垫资、充值返利与培训贷诱导应自动判定为 BLOCK', () => {
    const engine = new FilterEngine();

    const brushing = engine.evaluate(
      makeInput('居家线上兼职，主要负责网店刷单冲销量，需先垫付本金立返本佣，一单一结。')
    );
    expect(brushing.action).toBe('BLOCK');
    expect(brushing.evidences.some((e) => e.ruleId === 'FRAUD_BRUSHING_ADVANCE')).toBe(true);

    const recharge = engine.evaluate(
      makeInput('手机做任务兼职，每单需先充值返利20%，随做随提。')
    );
    expect(recharge.action).toBe('BLOCK');

    const trainingLoan = engine.evaluate(
      makeInput('零基础转行人工智能开发，需先签署培训分期协议实训3个月，毕业推荐就业。')
    );
    expect(trainingLoan.action).toBe('BLOCK');
    expect(trainingLoan.evidences.some((e) => e.ruleId === 'FRAUD_TRAINING_LOAN')).toBe(true);
  });

  it('否定语境（“不收押金”“免培训费”“谨防刷单”）与合规财务职责语境绝不能误触发拦截', () => {
    const engine = new FilterEngine();

    const negated1 = engine.evaluate(
      makeInput(
        '公司直招配送员，全程不收任何押金，无需缴纳保证金，免收培训费，提供带薪岗前培训。'
      )
    );
    expect(negated1.action).toBe('PASS');
    expect(negated1.scores.fraudScore).toBe(0);
    expect(negated1.negatedSignals.length).toBeGreaterThan(0);

    const negated2 = engine.evaluate(
      makeInput('职位说明：押金：无；报名费一律不收！切勿相信任何刷单垫资信息。')
    );
    expect(negated2.action).toBe('PASS');
    expect(negated2.scores.fraudScore).toBe(0);

    const accountingDuty = engine.evaluate(
      makeInput(
        '岗位职责：1. 负责核对客户投标保证金台账与收支明细；2. 跟进供应商履约保证金退还审批流程。',
        { title: '往来会计/商务财务' }
      )
    );
    expect(accountingDuty.action).toBe('PASS');
    expect(accountingDuty.scores.fraudScore).toBe(0);
  });

  it('单纯薪资较高或正常技术岗位必须保持正常显示（PASS），极高薪零门槛倒挂仅提醒（WARN）绝不自动隐藏', () => {
    const engine = new FilterEngine();

    const highSalaryNormal = engine.evaluate(
      makeInput(
        '负责云原生分布式数据库存储引擎架构设计与性能优化，熟悉 C++/Rust 与 Raft 协议。',
        {
          title: '资深存储架构师',
          salaryText: '50-80K·16薪',
          experienceText: '5-10年',
          educationText: '本科'
        }
      )
    );
    expect(highSalaryNormal.action).toBe('PASS');
    expect(highSalaryNormal.scores).toEqual({
      fraudScore: 0,
      harassmentScore: 0,
      jobAnomalyScore: 0,
      privacyScore: 0
    });

    const highSalaryNoReq = engine.evaluate(
      makeInput('工作轻松自由，团队氛围好，上手快，欢迎投递。', {
        title: '生活助理专员',
        salaryText: '45-65K',
        experienceText: '经验不限',
        educationText: '学历不限'
      })
    );
    expect(highSalaryNoReq.action).toBe('WARN');
    expect(highSalaryNoReq.scores.jobAnomalyScore).toBeGreaterThan(0);
    expect(highSalaryNoReq.scores.fraudScore).toBe(0);
  });

  it('站外私聊沟通单独出现仅提示（WARN），高风险但未达明确诈骗的多重证据应折叠（COLLAPSE）而非隐藏', () => {
    const engine = new FilterEngine();

    const wechatOnly = engine.evaluate(
      makeInput('负责品牌新媒体日常内容策划与选题运营，感兴趣可加微信详聊：hr_media2026')
    );
    expect(wechatOnly.action).toBe('WARN');
    expect(wechatOnly.scores.privacyScore).toBe(20);
    expect(wechatOnly.scores.fraudScore).toBe(0);

    const multiSuspicious = engine.evaluate(
      makeInput('在家兼职零门槛一部手机即可日赚800，有兴趣请下载指定APP查看排班任务。', {
        isHighValueCandidate: true
      })
    );
    expect(multiSuspicious.action).toBe('COLLAPSE');
    expect(multiSuspicious.scores.fraudScore).toBeGreaterThan(0);
    expect(multiSuspicious.scores.privacyScore).toBeGreaterThan(0);
    // 验证四维分数严格独立，绝未把 privacyScore 叠加进 fraudScore
    expect(multiSuspicious.scores.fraudScore).toBe(36);
    expect(multiSuspicious.scores.privacyScore).toBe(58);
  });

  it('骚扰招呼识别：模板群发、短时重复、轻度营销与同一招聘者正常补充工作信息严格区分，且骚扰分与诈骗分独立', () => {
    const engine = new FilterEngine();
    const baseTime = 1_700_000_000_000;

    // 1. 同一招聘者正常分段发送岗位补充信息 -> 不得误判为骚扰
    const msg1 = engine.evaluate(
      makeInput('您好，看到您的前端开发经历很匹配我们团队，目前在看杭州的新机会吗？', {
        identity: makeIdentity({ contentType: 'chat_message', id: 'msg_1', recruiterId: 'hr_normal' }),
        timestamp: baseTime
      })
    );
    const msg2 = engine.evaluate(
      makeInput('我们岗位薪资范围是 22-32K，周末双休，五险一金全额缴纳，办公地址在西溪湿地旁边。', {
        identity: makeIdentity({ contentType: 'chat_message', id: 'msg_2', recruiterId: 'hr_normal' }),
        timestamp: baseTime + 8_000
      })
    );
    expect(msg1.action).toBe('PASS');
    expect(msg2.action).toBe('PASS');
    expect(msg2.scores.harassmentScore).toBe(0);
    expect(msg2.scores.fraudScore).toBe(0);

    // 2. 轻度营销招呼 -> 仅 WARN 且只增加 harassmentScore，绝不认定为诈骗（fraudScore === 0）
    const marketingMsg = engine.evaluate(
      makeInput('同学你好，秋招竞争激烈，我们提供一对一大厂导师简历精修服务，助你拿心仪面试机会。', {
        identity: makeIdentity({ contentType: 'chat_message', id: 'msg_3', recruiterId: 'hr_mkt' }),
        timestamp: baseTime + 15_000
      })
    );
    expect(marketingMsg.action).toBe('WARN');
    expect(marketingMsg.scores.harassmentScore).toBeGreaterThan(0);
    expect(marketingMsg.scores.fraudScore).toBe(0);

    // 3. 不同招聘者发送高度相似的群发模板 -> 识别模板招呼（harassmentScore > 0，fraudScore === 0）
    engine.evaluate(
      makeInput('你好！看到你的资料非常契合，我们华东总部正在招募区域流量运营合伙人，时间自由无需坐班，感兴趣请回复了解方案。', {
        identity: makeIdentity({ contentType: 'chat_message', id: 'msg_4', recruiterId: 'hr_spam_a' }),
        timestamp: baseTime + 20_000
      })
    );
    const templateHit = engine.evaluate(
      makeInput('您好！看到您的资料十分契合，我们华南总部正在招募城市流量运营合伙人，时间自由不用坐班，有兴趣请回复查看方案。', {
        identity: makeIdentity({ contentType: 'chat_message', id: 'msg_5', recruiterId: 'hr_spam_b' }),
        timestamp: baseTime + 25_000
      })
    );
    expect(templateHit.scores.harassmentScore).toBeGreaterThan(0);
    expect(templateHit.scores.fraudScore).toBe(0);
    expect(templateHit.evidences.some((e) => e.ruleId === 'HARASS_TEMPLATE_GREETING')).toBe(true);

    // 4. 同一账号短时间连续重复刷屏 -> 识别重复骚扰
    const dupText = '您好，我们急招线上推广专员，每天两小时操作简单，看到请尽快回复我！';
    engine.evaluate(
      makeInput(dupText, {
        identity: makeIdentity({ contentType: 'chat_message', id: 'msg_6', recruiterId: 'hr_dup' }),
        timestamp: baseTime + 30_000
      })
    );
    const dup2 = engine.evaluate(
      makeInput(dupText, {
        identity: makeIdentity({ contentType: 'chat_message', id: 'msg_7', recruiterId: 'hr_dup' }),
        timestamp: baseTime + 35_000
      })
    );
    expect(dup2.scores.harassmentScore).toBeGreaterThanOrEqual(35);
    expect(dup2.evidences.some((e) => e.ruleId === 'HARASS_DUPLICATE_MESSAGE')).toBe(true);
    expect(dup2.scores.fraudScore).toBe(0);

    // 5. 两个不同公司的正常 HR 招聘同名岗位但表达各自真实岗位信息 -> 不得误判为群发模板
    const normalHrA = engine.evaluate(
      makeInput('您好，看到您的前端开发简历很匹配，我们西湖区团队在招资深前端工程师，薪资25-35K双休，方便发份简历吗？', {
        identity: makeIdentity({ contentType: 'chat_message', id: 'msg_8', recruiterId: 'hr_real_a' }),
        timestamp: baseTime + 40_000
      })
    );
    const normalHrB = engine.evaluate(
      makeInput('你好，请问近期在看新机会吗？我们是滨江智慧医疗企业，正在招聘前端开发工程师负责核心中台，期待沟通。', {
        identity: makeIdentity({ contentType: 'chat_message', id: 'msg_9', recruiterId: 'hr_real_b' }),
        timestamp: baseTime + 45_000
      })
    );
    expect(normalHrA.action).toBe('PASS');
    expect(normalHrB.action).toBe('PASS');
    expect(normalHrB.scores.harassmentScore).toBe(0);
  });

  it('安全降级机制：暂停开关、白名单、规则忽略、未知 DOM 结构与不稳定身份均严格生效', () => {
    const engine = new FilterEngine();
    const scamInput = makeInput('入职需先交纳600元押金，刷单垫资立返佣金。');

    // 暂停插件后不拦截
    const pausedSettings = createDefaultFilterSettings();
    pausedSettings.enabled = false;
    const pausedRes = engine.evaluate(scamInput, { settings: pausedSettings });
    expect(pausedRes.action).toBe('PASS');
    expect(pausedRes.bypassedBy).toBe('paused');

    // 白名单覆盖普通过滤，但明确附带安全警示
    const wlRes = engine.evaluate(scamInput, { isWhitelisted: true });
    expect(wlRes.action).toBe('PASS');
    expect(wlRes.bypassedBy).toBe('whitelist');
    expect(wlRes.whitelistSafetyNotice).toContain('不代表');

    // 忽略指定规则后跳过对应规则
    const ignoreSettings = createDefaultFilterSettings();
    ignoreSettings.ignoredRuleIds = ['FRAUD_FEE_DEPOSIT', 'FRAUD_BRUSHING_ADVANCE'];
    const ignoredRes = engine.evaluate(scamInput, { settings: ignoreSettings });
    expect(ignoredRes.action).toBe('PASS');

    // 页面 DOM 结构不确定时禁止自动隐藏（降级为 WARN）
    const uncertainDomRes = engine.evaluate({
      ...scamInput,
      domStructureCertain: false
    });
    expect(uncertainDomRes.action).toBe('WARN');
    expect(uncertainDomRes.bypassedBy).toBe('dom_uncertain');

    // 唯一标识不可靠（ephemeral）时禁止直接 BLOCK，降级为可展开 COLLAPSE
    const ephemeralIdRes = engine.evaluate({
      ...scamInput,
      identity: makeIdentity({ id: null, reliability: 'ephemeral' })
    });
    expect(ephemeralIdRes.action).toBe('COLLAPSE');
    expect(ephemeralIdRes.bypassedBy).toBe('identity_uncertain');
  });
});
