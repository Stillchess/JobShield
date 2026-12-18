# JobShield 更新记录

## [1.0.2] - 2026-12-18

### 本轮目标
解决的问题：
1. **问题 A（发现列表需手动点击才展示）**：消除 `> 8` 条岗位 `<details>` 默认折叠缺陷、工具栏缺少实时岗位数直达入口与表单挤压列表问题，实现打开 BOSS 岗位页自动识别、自动评分并在右侧发现中心实时自动展开显示全部岗位列表（30 岗零点击直接展示，动态新增自动增量刷新）。
2. **问题 B（保存偏好后缺少 BOSS 原生搜索辅助）**：在保留当前页自动重评的基础上，新增结构化搜索方案生成器与用户确认式 BOSS 原生搜索辅助（严格区分平台原生可筛条件与本地二次评分/排除条件，绝不将排除词、关注技能或办公方式塞入搜索框，支持多目标城市手动切换，绝不未经确认自动批量连搜）。
3. **问题 C（推荐岗位纯展示、无法关联真实职位与原生沟通）**：提取并校验真实 `detailUrl`、建立稳定岗位 ID 与存活原生 DOM 卡片的双向映射（支持框架重渲染自动重绑与节点移除释放引用），点击推荐岗位即可精准定位并切换 BOSS 右侧原生职位详情或打开真实详情页，无缝衔接 BOSS 原生“立即沟通”与“感兴趣（收藏）”并被动记录求职状态。
4. **版本单一事实源升级（`1.0.1` → `1.0.2`）**：`build-info.ts` 直接同步 `package.json` 版本号并由 `scripts/build.mjs` 强制校验 `manifest.json`，在页面悬浮工具栏、设置页、Popup 头部与诊断 JSON（新增 `scriptContext` 区分 `worker` / `content` / `popup`）统一呈现 `v1.0.2`。

### 修改内容
- 修改文件：
  - `package.json`、`manifest.json`、`src/core/build-info.ts`：统一升级版本至 `1.0.2`，消除硬编码回退版本。
  - `src/types/discovery.ts`：新增 `DiscoveryLifecycleStatus`、`DiscoveredJobStatus`、`DiscoveryCategoryFilter`、`DiscoveredJobRecord`、`DiscoveryPageSnapshot`、`BossNativeSearchCriteria` 类型定义。
  - `src/core/dom/identity-extractor.ts`、`src/core/dom/boss-adapter.ts`、`src/features/discovery/job-candidate.ts`：新增真实职位详情链接 `extractJobCardDetailUrl`（拦截伪协议，无链接绝不伪造）、多维结构化备用组合键、原生卡片摘要 `computeNativeJobCardDigest` 及独立 `.info-desc` 描述兼容。
  - `src/features/discovery/discovery-store.ts`（新增）：实现页面会话级岗位发现状态库，支持稳定 ID 去重、摘要+偏好签名增量缓存、DOM 重渲染自动重绑、卸载卡片释放 DOM 引用及明确生命周期状态机（`idle` / `waiting-dom` / `scanning` / `ready` / `partial` / `empty` / `unsupported` / `error`）。
  - `src/features/discovery/native-job-bridge.ts`（新增）：实现发现中心岗位点击定位真实 BOSS 原生卡片、由内向外冒泡切换右侧分栏详情、真实 `detailUrl` 打开、失效岗位 `unavailable` 明确提示，以及被动观测原生“立即沟通/收藏”点击更新状态。
  - `src/features/discovery/search-assistant.ts`（新增）：实现偏好驱动的 BOSS 原生搜索条件生成、多城市手动轮换及用户确认后的原生搜索框/筛选控件填充触发。
  - `src/ui/panel/tab-job-discovery.ts`、`src/ui/panel/panel-app.ts`、`src/ui/panel/panel-styles.ts`、`src/ui/content/page-toolbar.ts`、`src/ui/content/styles.ts`、`src/content/index.ts`：完成发现中心顶部自动展开列表、6 类结果筛选、工具栏 `v1.0.2` 版本与实时发现数胶囊、跨 Popup 消息同步及 BFCache `pageshow` 存活校验。
  - `src/core/storage/local-store.ts`、`src/core/diagnostics.ts`：加固 `chrome.storage` 原生 getter `try/catch` 保护，诊断报告新增 `scriptContext`、`extensionVersion`、`scriptVersion`。
  - `tests/v2-1-discovery-unit.test.ts`（新增）、`tests/v2-1-discovery-page.test.ts`（新增）、`scripts/v2-1-chrome-e2e.mjs`（新增）、`tests/diagnostics.test.ts`：新增完整单元、页面与真实 Chrome 30 岗未打包扩展端到端验收测试。

### 测试结果
- 类型检查：通过（`npm run typecheck` / `tsc --noEmit` 零错误）
- 自动化测试：通过（15 个测试文件，共 83 项测试全部通过，0 失败，0 跳过）
- Chrome 本地验证：通过（独立 Chrome 加载 `dist/` `v1.0.2`，30 岗零点击自动渲染、三列 Grid 保真、纵向 Flex 排序、偏好保存重评、原生搜索框确认填充、动态增量 +5 岗、第 25 号岗位精准切换右侧原生详情并点击原生“立即沟通”流转为“已沟通”、SPA 路由切换清理、页面刷新恢复及扩展重载零未捕获异常全部通过）
- BOSS 真实页面验证：B1–B12 待用户在真实登录态 Chrome 页面按验收表最终核验（严禁将本地靶场冒充真实线上结果）

### 遗留问题
- 未解决事项：
  1. 真实 BOSS 直聘线上登录态 `B1–B12` 验收项需用户在日常浏览器加载 `dist/` (`v1.0.2`) 后实测确认。
  2. BOSS 部分跨档自定义薪资（如 `3.5K—7K`）在平台前端无同名固定下拉档位时，不会伪造平台筛选，而是在应用关键词/城市后由 JobShield 本地评分引擎精确核分。

### Git Commit
分支 `feature/jobshield-2.1-discovery` 本地归档提交（详见 `dist/build-report.json`）

---

## [1.0.1] - 2026-12-18

### 本轮目标
解决的问题：
1. 建立跨 `manifest.json`、`package.json`、`dist/manifest.json`、`dist/build-report.json`、插件设置界面与本地诊断导出 JSON 的统一版本与构建标识追踪机制（`1.0.0` → `1.0.1`），解决无法确认 Chrome 实际加载产物版本与旧 Content Script 残留的问题。
2. 完成全仓 `src/` 下所有 Chrome Runtime / Storage / Tabs / Action API 调用链全局审计。
3. 升级本地诊断报告为 Schema V2（补齐 `productVersion`、`manifestVersion`、`buildTimestamp`、`gitCommit`、`module`、`eventType`、`lifecycleState`、`errorName`、`errorSummary`、`callStage`、`contextInvalidated` 共 11 项核对字段），并增加失效上下文（`Extension context invalidated`）熔断器，杜绝上下文失效后诊断模块继续调用 `chrome.runtime.sendMessage`。

### 修改内容
- 修改文件：
  - `manifest.json`、`package.json`：统一递增 PATCH 版本号 `1.0.0` → `1.0.1`。
  - `src/core/build-info.ts`（新增）：提供编译期注入与运行期 `chrome.runtime.getManifest()` 安全读取的版本/构建信息访问器，未注入字段严格返回 `unknown`，绝不伪造。
  - `scripts/build.mjs`：增加 `package.json` 与 `manifest.json` 版本强制一致性校验、Git Commit（含未提交工作区 `-dirty` 标记）与 ISO 构建时间注入，并输出 `dist/build-report.json`。
  - `src/core/diagnostics.ts`：升级诊断记录与导出报告结构，新增失效上下文熔断器（`deadRuntimeRef`）及 `diagnosticRows()` 安全降级，严格保持零页面正文/零敏感信息隐私边界。
  - `src/ui/panel/tab-filter-settings.ts`、`src/ui/panel/panel-app.ts`：在设置页新增版本与构建核对信息卡片（`JobShield 版本` / `Manifest 版本` / `Build ID` / `Build Time`），并在面板头部与本地诊断摘要中同步展示版本与构建标识。
  - `src/ui/panel/tab-job-discovery.ts`：移除排序切换按钮中的空 `catch` 块，统一接入 `uiError` 诊断记录。
  - `src/content/index.ts`、`src/core/dom/spa-observer.ts`、`src/core/storage/local-store.ts`、`src/background/service-worker.ts`、`src/ui/content/page-toolbar.ts`、`src/ui/panel/tab-hidden-records.ts`：保留并固化上一轮生命周期清理、通道解绑与本地诊断埋点基线。
  - `tests/diagnostics.test.ts`、`scripts/diagnostics-e2e.mjs`：补充 11 项诊断报告字段校验、失效上下文停止 `sendMessage` 熔断测试、设置页版本展示测试及独立 Chrome 进程实际加载版本与导出 JSON 一致性端到端核验。
- 修改原因：
  - 此前 `manifest.json` 与 `package.json` 长期停留在 `1.0.0`，界面与诊断报告均无版本号、Git Commit 与构建时间戳，导致无法区分“Chrome 未重载最新 `dist`”、“旧标签页残留旧版 `1.0.0` Content Script”与“新版代码仍存在遗漏调用路径”；同时 `diagnostics.ts` 在上下文失效后仍会尝试 `chrome.runtime.sendMessage`。

### 测试结果
- 类型检查：通过（`npm run typecheck` / `tsc --noEmit` 零错误）
- 自动化测试：通过（13 个测试文件，共 78 项测试全部通过）
- Chrome 本地验证：通过（独立临时用户数据目录加载 `dist/`，验证 Chrome 实际加载版本 `1.0.1`、设置页 `Build ID`/`Build Time`、诊断 JSON 导出 11 项字段与 `chrome.runtime.reload()` 后旧 Content Script 零未捕获异常停止）
- BOSS 真实页面验证：未执行（按两轮迭代规范，本轮不在真实 BOSS 页面打开 DevTools，待用户重新加载 `1.0.1` 并在真实 BOSS 页面正常浏览后导出新版 `JobShield-diagnostics.json` 进入下一轮根因修复）

### 遗留问题
- 未解决事项：
  1. 真实 BOSS 页面在加载 `1.0.1` 并刷新旧标签页后是否仍复现 `Extension context invalidated` 待用户导出新版 `JobShield-diagnostics.json` 实证确认。
  2. 代码审计已识别但按本轮“诊断先行、不盲目大改”原则留待第二轮最小范围修复的潜在风险点：`local-store.ts` 构造阶段 `detectChromeStorageArea()` / `detectChromeStorageEvents()` / `storageEvents.addListener` 对 `chrome.storage.*` 原生 getter 缺少 `try/catch`；`content/index.ts` 在 BFCache（`pagehide` 的 `event.persisted === true` 恢复后）未绑定 `pageshow` 存活校验。

### Git Commit
c536eb1 (代码提交基线)
