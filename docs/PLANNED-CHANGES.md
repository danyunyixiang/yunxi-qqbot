# 待实施变更计划（Planned Changes）

> 本文档记录**已拍板但尚未施工**的下一阶段改动规格。  
> **生命周期闭环**：每项施工验收完成后，过一遍 [`docs/UPDATE-CHECKLIST.md`](./UPDATE-CHECKLIST.md)，按需从本页核销并迁入 [`CHANGELOG.md`](../CHANGELOG.md)。  
> **脱敏约定**：主仓文档严禁写入真实 QQ 号、群号、本机绝对路径或私密记忆原文；涉及运行态数据清理/修复的条目一律写成可执行的通用匹配规则。

---

## 已拍板重构计划（v1.3 架构与双面板升级）

采用「先后端原生 ESM 零构建拆分，再前端零依赖拆包与 4-Tab 双面板交互升级，最后补齐仓库级文档导航与契约守卫」三阶段推进策略。

### Phase 1：后端模块化重构（原生 ESM 零构建，Facade Re-export 100% 兼容）

- **Batch 1A — `yunxi-qq-core` 配置与控制台拆分**
  - `plugins/yunxi-qq-core/src/config.js` → 拆为纯叶节点 `src/config/schema.js`（52 键白名单/禁写表、`KNOWN_REASONING_EFFORTS`、`DEFAULT_CONFIG`、`ConfigSchema` 保持 `@deepseek-ai/schemastery` default import、`listOf`）、`src/config/overrides.js`（校验、normalize、热覆盖原子读写与应用）、`src/config/patch-yaml.js`（仅依赖 `schema.js` 的 `listOf`，无依赖 YAML 解析与硬墙一致性检测），主文件保留 `export *` Facade。
  - `plugins/yunxi-qq-core/src/console-api.js` → 拆为 `src/console/http-guard.js`（同源校验、1 MiB 限流、JSON 读写与错误类型）、`src/console/model-catalog.js`（宿主 `llm` → `modelCatalog` → YAML 模型目录聚合），主文件保留路由分发、`mountConsoleApi` 及全部既有命名导出 re-export。
- **Batch 1B — `yunxi-qq-core` 入站命令与 Cron 拆分**
  - `plugins/yunxi-qq-core/src/inbound.js` → 拆出 `src/inbound-commands.js`（`SUPPORTED_SLASH_COMMANDS`、`parseSlashCommand`、斜杠命令执行与群主权限校验），主文件保留全部既有对外导出。
  - `plugins/yunxi-qq-core/src/schedules.js` → 拆出 `src/schedule-cron.js`（纯函数时间/星期/5 段 Cron 计算），主文件保留全部既有对外导出。
- **Batch 1C — `yunxi-qq-media` 消环、拆包与单测守卫加固**
  - 升级 `plugins/yunxi-qq-media/test/plugin-and-console.test.mjs` 中的 `src/` 静态扫描为递归扫描 `src/**/*.js`，确保新子目录不逃逸安全与 `@deepseek-ai/*` default-import 守卫。
  - 抽出纯叶节点 `src/media-utils.js`，彻底消除 `stickers.js ↔ tts.js` 既有循环依赖及 `comfy.js` 交叉引用；原模块保留 re-export 兼容既有单测。
  - 拆分 `src/tts.js` → `src/tts-wav.js` + `src/tts-voices.js`；拆分 `src/stickers.js` → `src/sticker-heal.js`；拆分 `src/config.js` → `src/config/schema.js`（纯叶节点，保持 `@deepseek-ai/schemastery` default import）+ `src/config/overrides.js` + Facade。
- **明确保持内聚不拆的模块**
  - `plugins/yunxi-qq-core/src/{session,tools,outbound,chunk,attachments}.js`
  - `plugins/yunxi-qq-media/src/{http-console,tools,prompt-tools,comfy,reminder-debounce}.js`

### Phase 2：前端零依赖拆包 + 双面板 4-Tab 排版与交互升级

- **零依赖组装与目录隔离**
  - 新增零依赖组装脚本 `scripts/build-clients.mjs`（纯 JS `h()`、无 JSX、无新增 `devDependencies`），内置 `vm.Script` 语法校验与 `--check` 产物字节一致性门禁；仍将生成的单文件 `plugins/yunxi-qq-{core,media}/client.js` 提交入库，100% 兼容 DSH `client-modules` 与 `link:` 直连。
  - 公共基础层放 `scripts/client-shared/`（≤150 行，强制 `yqc-` / `yqm-` CSS 前缀隔离，含 `apiRequest`、`ErrorBoundary`、`SwitchControl`、`StickySaveBar`）；插件前端源码放 `plugins/yunxi-qq-{core,media}/client-src/`（与 `src/` 物理隔离）。
  - 严格遵守 Mock React 5 原语（`Component / createElement / useState / useEffect / useCallback`），4 个 Tab 子视图设计为纯无状态展示组件。
- **双面板统一交互骨架**
  - 顶部紧凑状态栏 + 顶置全局反馈条 + 4 分段一级 Tab + 底部吸底未保存操作条（`N 项未保存` + 立即保存 + 放弃修改）。
  - **`QQ 通道` 4 Tabs**：`总览与模型`（健康态硬墙提示折叠为紧凑徽章、默认模型与思考强度、活跃会话账本及 `/reset` 行内二次确认防误触）/ `定时任务` / `权限与聊天` / `主动与高级`（低频项分组折叠）。
  - **`QQ 富媒体` 4 Tabs**：`总览与体检`（合并重复连通性体检入口）/ `语音与音色`（按 `ttsBackend` 条件展示并修复 `localTtsTimeoutMs` 与 `fishDefaultVoiceId` 共用 `<label>` 的焦点缺陷）/ `表情包库`（新增「全部 / 仅看异常」筛选，修正「一键自愈」按钮主次视觉层级）/ `限流与缓存`（`_shared` 兜底配额收入 `<details>` 高级区）。
  - 同步升级双插件 `test/client-contract.test.mjs`，覆盖 4-Tab 切换、`StickySaveBar` 与 `/reset` 行内二次确认全链路。

### Phase 3：AI 代码导航与仓库级契约闭环

- 新增根 [`AGENTS.md`](../AGENTS.md)（意图→文件路由表、验收命令、架构红线），并在双插件 `README.md` 补充内部模块边界表及修正既有过时条目。
- 新增仓库级守卫 `scripts/lib/repo-contracts.test.mjs`（校验 `AGENTS.md` 与插件 `README.md` 相对路径死链，以及 `scripts/build-clients.mjs --check` 产物一致性）并接入 `scripts/test-plugins.ps1` 默认执行链路。

### 通用验收门禁

每批交付均须通过 `scripts/test-plugins.ps1`、`scripts/doctor.ps1`、`scripts/capture.ps1 -DryRun` 与 `scripts/lib/privacy-scan.ps1` 检查；全部验收完成后按 [`docs/UPDATE-CHECKLIST.md`](./UPDATE-CHECKLIST.md) 核销本页并迁入 [`CHANGELOG.md`](../CHANGELOG.md)。

---

## 历史记录

- `v1.2.0` 计划项（P1–P5）已于 `2026-12-20` 全部实施、独立对抗验收并核销迁入 [`CHANGELOG.md`](../CHANGELOG.md)。
- 已知待跟进观察项统一记录在 [`docs/KNOWN-ISSUES.md`](./KNOWN-ISSUES.md)。
