# JobShield（V1.0 Balanced Mode）

面向 BOSS 直聘页面的纯本地 **智能招聘风险拦截器（Smart Recruitment Filter）** 与 **优质岗位发现器（Job Discovery）** Chrome 扩展（Manifest V3）。

## 核心特性

1. **Balanced Mode（平衡模式）四级拦截策略**：
   - `BLOCK`：仅针对存在直接诈骗证据（违规押金/保证金、刷单垫资/充值返利、培训贷/分期协议、跑分黑灰产）且无否定语境、页面结构与身份标识可靠的内容执行可恢复隐藏。
   - `COLLAPSE`：多项独立中高风险证据或高危隐私索取，保留原节点默认折叠，支持一键展开核实。
   - `WARN`：单一弱风险信号、岗位信息残缺、高薪零门槛倒挂、轻度营销或站外私聊提醒，不遮挡正常浏览。
   - `PASS`：无风险或命中否定/合规业务语境（如“全程不收任何押金”“管理投标保证金台账”）。
2. **四维独立风险评分**：`fraudScore`、`harassmentScore`、`jobAnomalyScore`、`privacyScore` 严格独立计算，绝不简单相加充当诈骗分；同一招聘者正常补充工作信息不判骚扰。
3. **100% 无损可恢复 DOM 与用户控制**：不删除平台原始节点、不调用私有接口、不修改账号状态；支持单条/批量恢复、招聘者白名单（附非安全认证警示）、规则忽略与一键暂停。
4. **优质岗位发现与三分离本地排序**：
   - 严格区分 `jobMatchScore`（8 维动态偏好匹配）、`jobQualityScore`（信息完整度）与 `jobRiskScore`（风险评估），未填偏好绝不默认假设，缺失字段绝不自动脑补。
   - 高匹配岗位若命中明确诈骗证据仍优先拦截警示。
   - 支持 **匹配度优先 / 薪资匹配优先 / 岗位信息质量优先 / 低风险优先 / 平台原始顺序** 本地 CSS `order` 无损排序。

## 开发与测试命令

```powershell
# 类型检查
npm run typecheck

# 运行 Phase A ~ Phase F 全部自动化测试
npm test

# 构建 Chrome MV3 扩展产物至 dist/
npm run build
```

## 在 Chrome 中加载扩展

1. 执行 `npm run build` 生成 `dist/` 目录。
2. 打开 Chrome 浏览器访问 `chrome://extensions/`，开启右上角 **开发者模式**。
3. 点击 **加载已解压的扩展程序**，选择 `e:\JobShield\dist` 目录即可使用。
