# `yunxi-qqbot` AI 导航地图（AGENTS.md）

> 本文件面向 AI 与维护者提供稳定的**意图 → 文件路由**、**必跑验收命令**与**架构红线**；细节规范与已知观察项见底部扩展文档指针。

## 一、任务意图 → 文件路由表

### 1. `yunxi-qq-core`（QQ 通道核心后端）

| 修改意图 | 对应文件 |
| :--- | :--- |
| 插件入口、Cordis 生命周期与服务装配 | `plugins/yunxi-qq-core/src/index.js`、`plugins/yunxi-qq-core/src/service.js` |
| 52 键热配置 Schema / 白名单 / 禁写表（纯叶节点） | `plugins/yunxi-qq-core/src/config/schema.js` |
| 热覆盖校验与原子落盘 / YAML 硬墙解析 / 聚合入口 | `plugins/yunxi-qq-core/src/config/overrides.js`、`plugins/yunxi-qq-core/src/config/patch-yaml.js`、`plugins/yunxi-qq-core/src/config.js` |
| 控制台 HTTP 路由 / 同源与 1 MiB 守卫 / 模型目录聚合 | `plugins/yunxi-qq-core/src/console-api.js`、`plugins/yunxi-qq-core/src/console/http-guard.js`、`plugins/yunxi-qq-core/src/console/model-catalog.js` |
| 入站管线、串行合并队列与斜杠命令 | `plugins/yunxi-qq-core/src/inbound.js`、`plugins/yunxi-qq-core/src/inbound-commands.js` |
| 会话账本与代次管理 / 上下文守卫 / 无头审批兜底 | `plugins/yunxi-qq-core/src/session.js`、`plugins/yunxi-qq-core/src/session-state.js`、`plugins/yunxi-qq-core/src/context-guard.js`、`plugins/yunxi-qq-core/src/approval.js` |
| 持久化定时任务与纯函数 Cron 计算 | `plugins/yunxi-qq-core/src/schedules.js`、`plugins/yunxi-qq-core/src/schedule-cron.js` |
| 冷场主动开口 / 群聊环形背景 / 聊天落盘 | `plugins/yunxi-qq-core/src/proactive.js`、`plugins/yunxi-qq-core/src/group-ring.js`、`plugins/yunxi-qq-core/src/chatlog.js` |
| 出站管线、`|||` 拟人分条、清洗与外发审计 | `plugins/yunxi-qq-core/src/outbound.js`、`plugins/yunxi-qq-core/src/chunk.js`、`plugins/yunxi-qq-core/src/sanitize.js`、`plugins/yunxi-qq-core/src/audit.js` |
| 合并转发、入站图缓存与 8 支核心 AI 工具 | `plugins/yunxi-qq-core/src/forward.js`、`plugins/yunxi-qq-core/src/attachments.js`、`plugins/yunxi-qq-core/src/tools.js` |
| OneBot 11 协议层与工作区原子工具 | `plugins/yunxi-qq-core/src/onebot/client.js`、`plugins/yunxi-qq-core/src/onebot/adapter.js`、`plugins/yunxi-qq-core/src/onebot/segment.js`、`plugins/yunxi-qq-core/src/workspace.js` |

### 2. `yunxi-qq-media`（语音、生图、表情包与防抖门卫）

| 修改意图 | 对应文件 |
| :--- | :--- |
| 插件入口与可选 `yunxiQq` 动态联动 | `plugins/yunxi-qq-media/src/index.js` |
| 公共日期/会话路径/魔数纯叶节点（零内部依赖） | `plugins/yunxi-qq-media/src/media-utils.js` |
| 25 键白名单 Schema（纯叶节点）/ 覆盖落盘 / 聚合入口 | `plugins/yunxi-qq-media/src/config/schema.js`、`plugins/yunxi-qq-media/src/config/overrides.js`、`plugins/yunxi-qq-media/src/config.js` |
| 双后端 TTS 编排 / WAV 响度均衡 / 音色与凭据解析 | `plugins/yunxi-qq-media/src/tts.js`、`plugins/yunxi-qq-media/src/tts-wav.js`、`plugins/yunxi-qq-media/src/tts-voices.js` |
| 表情包收藏发送与跨盘哈希自愈 | `plugins/yunxi-qq-media/src/stickers.js`、`plugins/yunxi-qq-media/src/sticker-heal.js` |
| ComfyUI 生图归档 / 控制台 API / 8 支媒体工具 | `plugins/yunxi-qq-media/src/comfy.js`、`plugins/yunxi-qq-media/src/http-console.js`、`plugins/yunxi-qq-media/src/tools.js`、`plugins/yunxi-qq-media/src/prompt-tools.js` |
| `<system-reminder>` 完整快照冷却防抖门卫 | `plugins/yunxi-qq-media/src/reminder-debounce.js` |

### 3. 双插件前端设置页、组装工具与仓库运维

| 修改意图 | 对应文件 |
| :--- | :--- |
| 零依赖客户端组装脚本与共享 UI 原语（≤150 行） | `scripts/build-clients.mjs`、`scripts/client-shared/ui-primitives.js` |
| `QQ 通道` 4-Tab 设置页源码与构建清单 | `plugins/yunxi-qq-core/client-src/manifest.json`、`plugins/yunxi-qq-core/client-src/constants.js`、`plugins/yunxi-qq-core/client-src/styles.js`、`plugins/yunxi-qq-core/client-src/index.js` |
| `QQ 通道` 4 个无状态 Tab 子视图 | `plugins/yunxi-qq-core/client-src/tab-overview-model.js`、`plugins/yunxi-qq-core/client-src/tab-schedules.js`、`plugins/yunxi-qq-core/client-src/tab-chat-rules.js`、`plugins/yunxi-qq-core/client-src/tab-proactive-advanced.js` |
| `QQ 富媒体` 4-Tab 设置页源码与构建清单 | `plugins/yunxi-qq-media/client-src/manifest.json`、`plugins/yunxi-qq-media/client-src/constants.js`、`plugins/yunxi-qq-media/client-src/styles.js`、`plugins/yunxi-qq-media/client-src/index.js` |
| `QQ 富媒体` 4 个无状态 Tab 子视图 | `plugins/yunxi-qq-media/client-src/tab-overview-health.js`、`plugins/yunxi-qq-media/client-src/tab-tts-voices.js`、`plugins/yunxi-qq-media/client-src/tab-stickers.js`、`plugins/yunxi-qq-media/client-src/tab-limits-debounce.js` |
| 仓库级契约测试（`--check` + 文档死链）与测试入口 | `scripts/lib/repo-contracts.test.mjs`、`scripts/test-plugins.ps1` |
| 双插件前端契约测试与媒体递归静态安全守卫 | `plugins/yunxi-qq-core/test/client-contract.test.mjs`、`plugins/yunxi-qq-media/test/client-contract.test.mjs`、`plugins/yunxi-qq-media/test/plugin-and-console.test.mjs` |
| 环境体检、脱敏采集、部署同步、隐私扫描与冷配置模板 | `scripts/doctor.ps1`、`scripts/capture.ps1`、`scripts/deploy.ps1`、`scripts/lib/privacy-scan.ps1`、`templates/profile/cordis.patch.yml.tmpl` |

## 二、必跑验收命令

```powershell
# 1. 修改 client-src/ 或 scripts/client-shared/ 后重新组装并校验字节一致
node scripts/build-clients.mjs
node scripts/build-clients.mjs --check

# 2. 全量单测（含 repo-contracts.test.mjs；传 -Plugin 可隔离跑单插件）
pwsh -File scripts/test-plugins.ps1

# 3. 环境健康、脱敏干跑与隐私泄漏门禁
pwsh -File scripts/doctor.ps1
pwsh -File scripts/capture.ps1 -DryRun
pwsh -File scripts/deploy.ps1 -DryRun
pwsh -File scripts/lib/privacy-scan.ps1
```

## 三、高危反直觉暗雷（必守红线）

1. `plugins/yunxi-qq-core/client.js` 与 `plugins/yunxi-qq-media/client.js` 为构建产物禁止手改；改 `client-src/` 后必跑 `node scripts/build-clients.mjs` 并过 `--check`。
2. 前端源码严禁放入 `plugins/*/src/`（须独立放 `client-src/`），防止污染后端 `src/**/*.js` 路由与安全静态守卫。
3. `plugins/` 下严禁新增非插件共享目录（公共前端放 `scripts/client-shared/`），避免污染 `pnpm-workspace.yaml` 与脚本插件遍历。
4. 前端设置页严禁使用 `useMemo` / `useRef` / `Fragment`（Mock React 仅支持 5 原语），4 个 Tab 子视图一律保持纯无状态展示组件。
5. `@deepseek-ai/schemastery` 须保持 default import，且 `@deepseek-ai/*` 仅允许写在 `peerDependencies`（防双包实例冲突）。
6. `plugins/yunxi-qq-media/src/media-utils.js` 与双插件 `src/config/schema.js` 为纯叶节点（零内部依赖），严禁反向引入业务模块。
7. 热配置白名单须保持四端键名与顺序一致（`src/config/schema.js`、`client-src/constants.js`、`scripts/capture.ps1`、私有仓模板），密钥仅走 `ctx.credentials`。
8. 改动 `privateAllow` / `groupAllow` 白名单后必须经 `scripts/capture.ps1` 与 `scripts/deploy.ps1` 同步 `dsh-mneme` 硬墙。
9. 主仓严禁写入真实 QQ 号、群号、密钥或本机私有路径；未经用户明确授权绝不重启运行中 DSH 或执行 `git push`。

## 四、扩展文档指针

- 收尾自检雷达与不可违背底线：[`docs/UPDATE-CHECKLIST.md`](docs/UPDATE-CHECKLIST.md)
- 已知观察项与排障记录：[`docs/KNOWN-ISSUES.md`](docs/KNOWN-ISSUES.md)
- 待实施变更计划与版本归档：[`docs/PLANNED-CHANGES.md`](docs/PLANNED-CHANGES.md)、[`CHANGELOG.md`](CHANGELOG.md)
- 插件能力与模块边界详表：[`plugins/yunxi-qq-core/README.md`](plugins/yunxi-qq-core/README.md)、[`plugins/yunxi-qq-media/README.md`](plugins/yunxi-qq-media/README.md)
