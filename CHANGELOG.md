# JobShield 更新记录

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
