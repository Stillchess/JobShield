import { createServer } from 'node:http';
import { readFileSync, existsSync } from 'node:fs';
import { resolve, extname, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = dirname(fileURLToPath(import.meta.url));
const root = resolve(__dirname, '..');
const distDir = resolve(root, 'dist');
const port = 4173;

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8'
};

const TESTBENCH_HTML = `<!DOCTYPE html>
<html lang="zh-CN" data-jobshield-testbench="true">
<head>
  <meta charset="UTF-8" />
  <title>JobShield × BOSS直聘 2026 真实 DOM 全功能实测靶场</title>
  <style>
    body { margin: 0; font-family: -apple-system, BlinkMacSystemFont, "PingFang SC", "Microsoft YaHei", sans-serif; background: #f4f6f9; color: #222; }
    .top-bar { background: #00bebd; color: #fff; padding: 12px 24px; display: flex; justify-content: space-between; align-items: center; }
    .top-bar h1 { margin: 0; font-size: 17px; }
    .sim-controls { background: #fff; border-bottom: 1px solid #e5e7eb; padding: 10px 24px; display: flex; gap: 10px; align-items: center; flex-wrap: wrap; }
    .sim-btn { background: #0f172a; color: #fff; border: none; border-radius: 6px; padding: 6px 12px; font-size: 12px; cursor: pointer; }
    .sim-btn:hover { opacity: 0.9; }
    .layout { display: grid; grid-template-columns: 1.25fr 0.95fr; gap: 16px; max-width: 1320px; margin: 16px auto; padding: 0 16px 90px; }
    ul.rec-job-list { list-style: none; margin: 0; padding: 0; display: block; }
    li.card-area { margin-bottom: 12px; }
    .job-card-wrap { background: #fff; border-radius: 10px; border: 1px solid #e2e8f0; padding: 14px 16px; box-shadow: 0 1px 3px rgba(0,0,0,0.04); }
    .job-title { display: flex; justify-content: space-between; align-items: center; margin-bottom: 8px; }
    .job-name { font-size: 15px; font-weight: 700; color: #1e293b; text-decoration: none; }
    .job-salary { font-size: 15px; font-weight: 700; color: #fe574a; }
    .tag-list { list-style: none; padding: 0; margin: 0 0 10px; display: flex; gap: 6px; flex-wrap: wrap; }
    .tag-list li { background: #f1f5f9; color: #475569; font-size: 12px; padding: 2px 8px; border-radius: 4px; }
    .job-card-footer { display: flex; justify-content: space-between; align-items: center; font-size: 12px; color: #64748b; border-top: 1px dashed #f1f5f9; padding-top: 8px; flex-wrap: wrap; gap: 6px; }
    .boss-info { color: #334155; text-decoration: none; font-weight: 600; }
    .info-desc { width: 100%; color: #475569; margin-top: 4px; font-size: 12px; }
    .right-col { display: flex; flex-direction: column; gap: 14px; }
    .job-detail-box, .chat-conversation { background: #fff; border-radius: 10px; border: 1px solid #e2e8f0; padding: 16px; }
    .job-detail-info { display: flex; justify-content: space-between; margin-bottom: 10px; }
    .chat-conversation h3 { margin: 0 0 10px; font-size: 14px; }
    .message-item { padding: 8px 10px; border-radius: 8px; background: #f8fafc; margin-bottom: 8px; border: 1px solid #e2e8f0; }
    .message-item.item-myself { background: #e0f2fe; border-color: #bae6fd; }
  </style>
</head>
<body>
  <header class="top-bar header-wrap">
    <h1>BOSS直聘 2026 真实 DOM 结构全链路仿真测试台（已挂载真实编译版 dist/content.js）</h1>
    <span>Balanced Mode V1.0</span>
  </header>

  <div class="sim-controls">
    <strong>动态场景触发器：</strong>
    <button class="sim-btn" id="btn-append-scam">模拟滚动加载：新增一条“押金+刷单”诈骗岗位</button>
    <button class="sim-btn" id="btn-append-gem">模拟滚动加载：新增一条排序靠后的优质前端岗位</button>
    <button class="sim-btn" id="btn-append-spam-msg">模拟收到重复群发骚扰招呼</button>
  </div>

  <main class="layout" id="main">
    <section>
      <ul class="rec-job-list" id="live-job-list">
        <!-- 1. 正常普通岗位（采用真实 BOSS 直聘登录态 PUA 私用区字体编码 \uE032\uE035-\uE033\uE031K => 14-20K） -->
        <li class="card-area" id="card-normal-java">
          <div class="job-card-wrap">
            <div class="job-card-box">
              <div class="job-info">
                <div class="job-title">
                  <a href="/job_detail/job_java_001.html" class="job-name">Java 后端开发工程师</a>
                  <span class="job-salary">&#xe032;&#xe035;-&#xe033;&#xe031;K</span>
                </div>
                <ul class="tag-list"><li>1-3年</li><li>本科</li><li>SpringBoot</li><li>MySQL</li></ul>
              </div>
              <div class="job-card-footer">
                <a href="/gongsi/comp_java_001.html" class="boss-info"><span class="boss-name">泉州海丝软件有限公司</span></a>
                <span class="company-location">泉州·丰泽区</span>
                <div class="info-desc">负责企业内部 ERP 系统日常维护开发，周末双休，五险一金。</div>
              </div>
            </div>
          </div>
        </li>

        <!-- 2. 明确高危诈骗岗位（BLOCK 自动隐藏） -->
        <li class="card-area" id="card-confirmed-scam">
          <div class="job-card-wrap">
            <div class="job-card-box">
              <div class="job-info">
                <div class="job-title">
                  <a href="/job_detail/job_scam_002.html" class="job-name">电商平台居家兼职录入员</a>
                  <span class="job-salary">10-18K</span>
                </div>
                <ul class="tag-list"><li>经验不限</li><li>学历不限</li><li>线上兼职</li></ul>
              </div>
              <div class="job-card-footer">
                <a href="/gongsi/comp_scam_002.html" class="boss-info"><span class="boss-name">某创盈网络工作室</span></a>
                <span class="company-location">泉州·鲤城区</span>
                <div class="info-desc">线上刷单冲销量，办理入职前需缴纳500元工服设备押金，每单先垫付本金立返佣金。</div>
              </div>
            </div>
          </div>
        </li>

        <!-- 3. 否定语境正常岗位（含“押金/培训费”但承诺不收费 -> PASS 绝不误杀） -->
        <li class="card-area" id="card-negated-safe">
          <div class="job-card-wrap">
            <div class="job-card-box">
              <div class="job-info">
                <div class="job-title">
                  <a href="/job_detail/job_safe_neg_003.html" class="job-name">直营门店运营管培生（全职）</a>
                  <span class="job-salary">8-13K</span>
                </div>
                <ul class="tag-list"><li>1-3年</li><li>大专</li><li>门店运营</li></ul>
              </div>
              <div class="job-card-footer">
                <a href="/gongsi/comp_retail_003.html" class="boss-info"><span class="boss-name">闽南新零售连锁集团</span></a>
                <span class="company-location">厦门·思明区</span>
                <div class="info-desc">公司直招！全程不收任何押金，免收保证金，无任何培训费，带薪岗前培训，谨防刷单诈骗。</div>
              </div>
            </div>
          </div>
        </li>

        <!-- 4. 多重风险存疑岗位（未达明确诈骗 -> COLLAPSE 默认折叠可展开） -->
        <li class="card-area" id="card-highrisk-collapse">
          <div class="job-card-wrap">
            <div class="job-card-box">
              <div class="job-info">
                <div class="job-title">
                  <a href="/job_detail/job_collapse_004.html" class="job-name">居家副业推广助理</a>
                  <span class="job-salary">12-20K</span>
                </div>
                <ul class="tag-list"><li>经验不限</li><li>居家办公</li></ul>
              </div>
              <div class="job-card-footer">
                <a href="/gongsi/comp_media_004.html" class="boss-info"><span class="boss-name">星耀流量传媒</span></a>
                <span class="company-location">泉州·晋江市</span>
                <div class="info-desc">零门槛一部手机即可日赚800，感兴趣请点击链接下载安装内部任务APP查看排班。</div>
              </div>
            </div>
          </div>
        </li>

        <!-- 5. 单一弱异常信号岗位（极高薪但经验学历双不限 -> WARN 仅提醒不遮挡） -->
        <li class="card-area" id="card-anomaly-warn">
          <div class="job-card-wrap">
            <div class="job-card-box">
              <div class="job-info">
                <div class="job-title">
                  <a href="/job_detail/job_warn_005.html" class="job-name">商务生活助理</a>
                  <span class="job-salary">45-70K</span>
                </div>
                <ul class="tag-list"><li>经验不限</li><li>学历不限</li></ul>
              </div>
              <div class="job-card-footer">
                <a href="/gongsi/comp_warn_005.html" class="boss-info"><span class="boss-name">某商贸咨询中心</span></a>
                <span class="company-location">厦门·湖里区</span>
                <div class="info-desc">工作轻松时间自由，欢迎投递沟通。</div>
              </div>
            </div>
          </div>
        </li>

        <!-- 6. 排序靠后的宝藏优质前端岗位（高匹配 + 高完整度 + 零风险） -->
        <li class="card-area" id="card-hidden-gem">
          <div class="job-card-wrap">
            <div class="job-card-box">
              <div class="job-info">
                <div class="job-title">
                  <a href="/job_detail/job_gem_006.html" class="job-name">资深前端开发工程师（全职）</a>
                  <span class="job-salary">25-38K·15薪</span>
                </div>
                <ul class="tag-list"><li>3-5年</li><li>本科</li><li>TypeScript</li><li>React</li><li>Vue</li><li>工程化</li></ul>
              </div>
              <div class="job-card-footer">
                <a href="/gongsi/comp_gem_006.html" class="boss-info"><span class="boss-name">瑞云数智科技有限公司</span></a>
                <span class="company-location">厦门·思明区·软件园二期</span>
                <div class="info-desc">负责核心云原生数据可视化平台前端架构设计与性能优化，六险一金全额，周末双休不加班。</div>
              </div>
            </div>
          </div>
        </li>
      </ul>
    </section>

    <aside class="right-col">
      <div class="job-detail-box" id="right-detail-box">
        <div class="job-detail-header">
          <div class="job-detail-info">
            <span class="job-name">资深前端开发工程师（全职）</span>
            <span class="job-salary">25-38K·15薪</span>
          </div>
        </div>
        <a href="/job_detail/job_gem_006.html" style="font-size:12px;color:#00bebd;">查看完整职位页</a>
        <div class="job-detail-body" style="margin-top:8px;font-size:13px;line-height:1.6;">
          岗位职责：1. 负责前端核心组件库与微前端底座演进；2. 推动工程化构建与首屏性能优化。全程不收任何押金，入职配发顶配办公设备。
        </div>
      </div>

      <div class="chat-conversation" data-recruiter-id="hr_chat_mkt_01" id="chat-box">
        <div class="user-info" style="margin-bottom:8px;font-size:12px;color:#475569;">
          <div class="base-info"><div class="name-content">当前对话：<span class="name-text">王先生</span> · HRBP人事主管</div></div>
        </div>
        <h3>沟通招呼消息实时检测区</h3>
        <div class="message-item item-friend" data-mid="m_pk_sys_00">
          <div class="message-content"><div class="articles-center"><div class="message-card-wrap"><p>系统分析：你与该职位竞争者PK情况（击败86%求职者）</p></div></div></div>
        </div>
        <div class="message-item item-myself" data-mid="m_self_01">
          <p class="text">您好，请问这个岗位需要交500元押金吗？</p>
        </div>
        <div class="message-item item-friend" data-mid="m_hr_normal_01" data-recruiter-id="hr_normal_tech">
          <div class="message-content"><div class="text"><p><span class="text-content">您好，我们岗位薪资 25-38K，双休六险一金全额，办公地点在软件园二期，全程不收任何押金。</span></p></div></div>
        </div>
        <div class="message-item item-friend" data-mid="m_hr_mkt_02" data-recruiter-id="hr_mkt_coach">
          <div class="message-content"><div class="text"><p><span class="text-content">同学你好，春招竞争激烈，我们提供一对一大厂导师简历精修服务与付费内推咨询，助你快速拿Offer。</span></p></div></div>
        </div>
      </div>
    </aside>
  </main>

  <script>
    let dynCounter = 100;
    document.getElementById('btn-append-scam').addEventListener('click', () => {
      dynCounter++;
      const li = document.createElement('li');
      li.className = 'card-area';
      li.id = 'card-dyn-scam-' + dynCounter;
      li.innerHTML = \`
        <div class="job-card-wrap"><div class="job-card-box">
          <div class="job-info">
            <div class="job-title">
              <a href="/job_detail/dyn_scam_\${dynCounter}.html" class="job-name">AI实训转行学徒 #\${dynCounter}</a>
              <span class="job-salary">12-18K</span>
            </div>
            <ul class="tag-list"><li>经验不限</li><li>零基础</li></ul>
          </div>
          <div class="job-card-footer">
            <a href="/gongsi/dyn_comp_\${dynCounter}.html" class="boss-info"><span class="boss-name">某教育实训基地</span></a>
            <span class="company-location">泉州·丰泽区</span>
            <div class="info-desc">零基础岗前实训3个月，入职前需签署培训分期协议缴纳实训学费16800元。</div>
          </div>
        </div></div>\`;
      document.getElementById('live-job-list').appendChild(li);
    });

    document.getElementById('btn-append-gem').addEventListener('click', () => {
      dynCounter++;
      const li = document.createElement('li');
      li.className = 'card-area';
      li.id = 'card-dyn-gem-' + dynCounter;
      li.innerHTML = \`
        <div class="job-card-wrap"><div class="job-card-box">
          <div class="job-info">
            <div class="job-title">
              <a href="/job_detail/dyn_gem_\${dynCounter}.html" class="job-name">前端架构师 #\${dynCounter}（全职）</a>
              <span class="job-salary">30-45K·16薪</span>
            </div>
            <ul class="tag-list"><li>5-10年</li><li>本科</li><li>TypeScript</li><li>React</li><li>微前端</li></ul>
          </div>
          <div class="job-card-footer">
            <a href="/gongsi/dyn_gem_comp_\${dynCounter}.html" class="boss-info"><span class="boss-name">海西云创科技</span></a>
            <span class="company-location">厦门·思明区</span>
            <div class="info-desc">负责大型跨端研发体系建设，技术氛围浓厚，双休弹性打卡。</div>
          </div>
        </div></div>\`;
      document.getElementById('live-job-list').appendChild(li);
    });

    document.getElementById('btn-append-spam-msg').addEventListener('click', () => {
      const chat = document.getElementById('chat-box');
      for (let k = 1; k <= 2; k++) {
        dynCounter++;
        const div = document.createElement('div');
        div.className = 'message-item item-friend';
        div.setAttribute('data-mid', 'm_dup_' + dynCounter);
        div.setAttribute('data-recruiter-id', 'hr_spam_repeater');
        div.innerHTML = '<p class="text">急招线上兼职推广合伙人，关注公众号扫码进群领新人任务福利红包！</p>';
        chat.appendChild(div);
      }
    });
  </script>
  <script src="/content.js"></script>
</body>
</html>`;

const server = createServer((req, res) => {
  const urlPath = (req.url || '/').split('?')[0];
  if (urlPath === '/' || urlPath === '/testbench.html') {
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
    res.end(TESTBENCH_HTML);
    return;
  }

  const filePath = resolve(distDir, '.' + urlPath);
  if (filePath.startsWith(distDir) && existsSync(filePath)) {
    const ext = extname(filePath);
    res.writeHead(200, { 'Content-Type': MIME_TYPES[ext] || 'application/octet-stream' });
    res.end(readFileSync(filePath));
    return;
  }

  res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
  res.end('Not Found');
});

server.listen(port, '127.0.0.1', () => {
  console.log(`JobShield live testbench listening on http://localhost:${port}/testbench.html`);
});
