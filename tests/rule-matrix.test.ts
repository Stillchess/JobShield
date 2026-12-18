import {it,expect} from 'vitest';
import {FilterEngine} from '../src/features/filtering/filter-engine';
import {createDefaultFilterSettings} from '../src/features/filtering/filter-settings';
import {parseSalaryText} from '../src/features/discovery/job-candidate';

const cases = {
  FRAUD_FEE_DEPOSIT:'先交500元押金',
  FRAUD_BRUSHING_ADVANCE:'做任务需先充值',
  FRAUD_TRAINING_LOAN:'办理培训贷入职',
  FRAUD_BLACK_GRAY_ILLEGAL:'银行卡跑分',
  FRAUD_SUSPICIOUS_SELF_PAY:'自行购买指定设备',
  FRAUD_EASY_HIGH_PAY_LURE:'零门槛日赚900元',
  HARASS_DUPLICATE_MESSAGE:'欢迎加入我们的招聘团队',
  HARASS_TEMPLATE_GREETING:'居家办公线上兼职每天两到三小时无需经验手机电脑均可操作有兴趣加我沟通详情',
  HARASS_IRRELEVANT_MARKETING:'付费简历优化',
  HARASS_TRAFFIC_DIVERSION:'扫码进群领福利',
  ANOMALY_INCOMPLETE_POSTING:'急聘',
  ANOMALY_EXTREME_SALARY_NO_REQ:'经验不限 学历不限',
  ANOMALY_SLOGAN_ONLY_DESC:'只要你想赚钱，月入过万不是梦，带你实现财富自由',
  PRIVACY_SENSITIVE_CREDENTIALS:'请提供短信验证码',
  PRIVACY_HIGH_RISK_EXTERNAL_APP:'请下载指定APP',
  PRIVACY_OFF_PLATFORM_CONTACT:'请加微信私聊'
};
for(const [id,text] of Object.entries(cases)){
  it(id+' responds to ignore and category settings',()=>{
    function hit(mode:string){
      const engine=new FilterEngine();
      const settings=createDefaultFilterSettings();
      const category=id.startsWith('HARASS_')?'harassment':id.startsWith('ANOMALY_')?'jobAnomaly':id.startsWith('PRIVACY_')?'privacy':'fraud';
      if(mode==='ignore')settings.ignoredRuleIds=[id];
      if(mode==='off')settings.categories[category]=false;
      const input: import('../src/types/risk').EvaluationInput={identity:{contentType:id.startsWith('ANOMALY')?'job_card':'chat_message',reliability:'stable',recruiterId:'example',id:'a'},text,timestamp:1000,
        ...(id.includes('EXTREME')?{title:'文员',salaryText:'50-80K',educationText:'学历不限',experienceText:'经验不限',tags:['经验不限','学历不限']}: {})};
      if(id.includes('DUPLICATE'))engine.evaluate(input,{settings});
      return engine.evaluate({...input,timestamp:1200,identity:{...input.identity,id:'b'}},{settings}).evidences.some(e=>e.ruleId===id);
    }
    expect(['normal','ignore','off'].map(hit)).toEqual([true,false,false]);
  });
}
it.each([['6-9K·13薪','month_k',6,13],['1-2万','month_k',10,12],['5000-6000元/月','month_k',5,12],['200-300元/天','day',4.3,12],['20-30元/时','hour',20,12]])('薪资 %s',(raw,unit,minK,months)=>{
  expect(parseSalaryText(raw)).toMatchObject({unit,minK,months});
});
it.each(['面议','9-6K','0-3K','12-16万/年'])('不作为月薪 %s',raw=>expect(parseSalaryText(raw)).toBeNull());
