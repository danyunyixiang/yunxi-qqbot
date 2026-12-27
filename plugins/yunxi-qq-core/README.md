# `yunxi-qq-core`

面向 **DeepSeek Harness (DSH)** 的独立可复用 QQ 通道插件，内置 OneBot 11 正向 WebSocket 协议层、按对象隔离工作区与持久化会话账本、持久化定时任务引擎、自适应冷场主动开口，以及原生 DSH `设置 → QQ 通道` 控制台。

---

## 核心能力

### 1. OneBot 11 协议层与复杂消息处理
- **轻量协议层**：仅依赖 `ws`，支持断线指数退避自动重连、`echo` 回执关联与超时保护、OneBot `array` 消息段编解码；内部抽离协议适配层便于后续无缝迁移至其他兼容实现（如 LLBot）。
- **私聊 / 群聊治理**：支持私聊与群聊白名单模式、群聊 `@`/引用触发（`requireMention`）、连发消息时间窗合并（`mergeWindowMs`，默认 5 秒）。
- **纯内存群聊环形背景**：对白名单群的日常发言静默缓存最近 15 条 / 30 分钟内文本（不下载未触发图片的二进制，零额外 API 调用），仅在机器人被触发时附带上次回复之后的新背景。
- **引用与合并转发解析**：
  - 引用消息自动调用 `get_msg` 获取原内容；若原消息含图片，经 QQ CDN 域名白名单校验（防 SSRF）下载至 `cache/inbound/` 并通过可选 `attachments` 服务转为多模态附件。
  - 合并转发调用 `get_forward_msg` 递归展开，硬限最多 **2 层嵌套、25 条消息、4000 字**，内含图片默认以轻量占位 `[图片#fN]` 展示（0 预下载），由 AI 按需调用 `qq_view_image` 懒加载（单轮硬上限 3 张）。
  - 明确不做分享卡片抓取与语音条 ASR。

### 2. 会话账本、工作区隔离与记忆白名单契约
- **目录命名契约**：严格按 `私聊_<uin>` 与 `群_<gid>` 隔离每个对话对象的工作区，无缝对接 `dsh-agent-persona` 与 `dsh-mneme` 的 `scopeHardWallWorkspaces`。
- **人类消息源隔离**：
  - 真实人类 QQ 消息严格标记 `source: { kind: 'user' }`，确保 `dsh-mneme` 召回、蒸馏、快照与日记全链路正常工作；
  - 主动开口、定时唤醒与上下文交接统一标记 `source: { kind: 'plugin:yunxi-qq', form: 'notice' }`，绝不污染记忆库。
- **持久化会话账本（`state/sessions.json`）**：每次代次递增或会话切换立即 `tmp + fsync + rename` 原子落盘，重启 DSH 不会倒流回旧会话；创建与恢复会话双路径均通过 `setup` 挂载 `agentPresets.mount`，并调用 `sessionTitle.rename()` 生成高辨识度会话标题。
- **高 Token 上下文守卫**：达到阈值（默认 150K / 15%）平滑开启新会话并注入上下文交接提示。
- **无头审批快速兜底**：为所属 QQ 会话挂载 `approval/request` 监听，意外触发审批时立即返回 `rejected` 并记日志，杜绝无头会话永久挂起。

### 3. 串行队列、出站清洗与安全审计
- 按对话对象维护独立串行队列与排队合并，配合 `maxTurnMs` 超时保护与 `/stop` 强制中断（调用 `agent.cancel({ kind: 'user' })` 并清空待合并队列）。
- 出站管线自动剥离 `<think>` / `<system-reminder>` / 工具草稿、避免 `qq_send` 与终稿复读、执行 **`auditOutbound()`** 拦截本地路径与敏感密钥泄漏、支持 5 秒同句去重、分段上限与分段间隔，以及 `[SILENT]` 静音协议。
- 用户消息、助手终稿与 `qq_send` / `qq_reply` 工具发言统一落盘至 `workspace/<peer>/聊天记录/YYYY-MM-DD.md`。

### 4. 持久化 QQ 定时引擎（`state/schedules.json`）
- 支持一次性与周期任务（间隔 / 每日 / 每周等），重启 DSH 与执行 `/reset` 均不丢失。
- **离线 Misfire 策略**：一次性任务错过超过宽限期（默认 10 分钟）自动标 `expired` 并记录日志，绝不在半夜补发；周期任务重启时直接重算下一次未来触发时间，避免补发风暴。
- **权限与作用域隔离**：私聊可自由创建（受单对象与总量上限保护）；群聊仅 `ownerIds` 可创建/取消（合并批次中所有发言者均须属于 `ownerIds`）；严禁跨会话发送。
- **双触发模式**：默认唤醒 AI 按人设自然开口（`notice` 源），也支持零 Token 的纯文本直发提醒；控制台支持软取消与 `?purge=1` 永久清除历史记录。

### 5. 自适应冷场主动开口（仅私聊）
- 支持免打扰时段、每日上限、`[SILENT]` 计次；首次冷场带随机抖动区间（默认 30~50 分钟），对方未回时按退避系数逐次拉长，**连续 2 次未回自动暂停直至对方再次开口**。

---

## AI 工具清单（8 支）

| 工具名 | 作用说明 |
| :--- | :--- |
| `qq_send` | 向当前对话发送文本消息（保留 `text` 入参字段兼容 `dsh-mneme` 摘要提取） |
| `qq_reply` | 以引用回复形式发送文本消息（保留 `text` 入参字段） |
| `qq_send_image` | 发送本地图片文件（内置私聊/群聊独立频率限制） |
| `qq_send_voice` | 发送本地语音文件（对接 OneBot `record` 段） |
| `qq_view_image` | 按需懒加载合并转发中 `[图片#fN]` 占位图片（严格会话隔离 + 单轮硬上限 3 张） |
| `qq_schedule_create` | 为当前对话创建一次性或周期定时任务（AI 唤醒 / 纯文本模式） |
| `qq_schedule_list` | 查看当前对话的定时任务列表与状态 |
| `qq_schedule_cancel` | 取消当前对话的指定定时任务 |

---

## 斜杠命令

支持自动剥离群聊 `@机器人` 前缀与全角斜杠 `／`。**群聊中全部斜杠命令严格仅限 `ownerIds` 执行**；白名单私聊对象可直接使用：

| 命令 | 说明 |
| :--- | :--- |
| `/reset [标题]` | 结束当前会话并开启新一代次会话，可选自定义会话标题 |
| `/stop` | 立即取消正在运行的 AI 回合（`agent.cancel`）并清空待处理队列 |
| `/status` | 查看 OneBot 连接状态、当前代次/会话 ID、队列与活跃定时数 |
| `/schedules` | 列出当前对话所有活跃定时任务 |
| `/help` | 查看可用斜杠命令说明 |

---

## 跨插件服务接口（`ctx.yunxiQq`）

插件通过 Cordis `Service` 子类暴露 `yunxiQq` 服务，供 `yunxi-qq-media` 等扩展以可选注入（`ctx.inject(['yunxiQq'], ...)`）安全联动，无需文件轮询：

- `sendImage(target, filePath, opts)` / `sendVoice(target, filePath, opts)` / `sendText(target, text, opts)`
- `getActiveTurnContext()` / `checkImageRateLimit(target)` / `getImageRateConfig()` / `isConnected()` / `getStatus()`

---

## 设置页控制台与安全围栏

前端 `client.js` 注册至 DSH 原生 **设置 → QQ 通道**（外层包裹 React `ErrorBoundary`，后端调用 `settings.configure({ auto: false }, ctx.fiber)` 关闭重复自动表单）。控制台提供 WS 在线态监控、**默认模型与思考强度切换**（实时拉取宿主可用服务商/模型及支持的 `reasoningEfforts`，原子持久化至 `state/qq-core.overrides.json`，新建与 `/reset` 重置会话立即生效）、活跃会话一览与一键 `/reset`、定时任务增删改查及彻底清除、52 项严格白名单热参数调整，以及**白名单与 `dsh-mneme` `scopeHardWallWorkspaces` 硬墙一致性提示**。

所有后端接口均挂载在 DSH 原生 `webServer` 下，逐路由校验 `connection.requestRejection(req)`，所有写接口额外强校验同源（`Origin`/`Host`/`Sec-Fetch-Site`）与 ≤ 1 MiB 请求体上限，并拒绝一切禁止字段（如 `accessToken`、`wsUrl`、`selfId`、本地路径、`preset`）：

- `GET /api/yunxi-qq-core/status`
- `GET /api/yunxi-qq-core/models`
- `GET /api/yunxi-qq-core/sessions` / `POST /api/yunxi-qq-core/sessions/reset`
- `GET /api/yunxi-qq-core/schedules` / `POST /api/yunxi-qq-core/schedules` / `DELETE /api/yunxi-qq-core/schedules/:id`（支持 `?purge=1`）
- `GET /api/yunxi-qq-core/overrides` / `POST /api/yunxi-qq-core/overrides`

---

## 内部模块分层与依赖方向

| 层级 | 文件 | 职责与依赖边界 |
| :--- | :--- | :--- |
| 入口与服务 | `src/index.js`、`src/service.js` | Cordis 插件入口与 `ctx.yunxiQq` 跨插件服务 |
| 配置层（DAG） | `src/config.js` → `src/config/schema.js`、`src/config/overrides.js`、`src/config/patch-yaml.js` | `src/config/schema.js` 为纯叶节点（52 键白名单、默认配置、`ConfigSchema`）；`overrides.js` 与 `patch-yaml.js` 仅单向依赖 `schema.js`，互不依赖 |
| 控制台 API | `src/console-api.js` → `src/console/http-guard.js`、`src/console/model-catalog.js` | 路由分发与同源/1 MiB 守卫、宿主模型目录聚合 |
| 入站与定时 | `src/inbound.js` → `src/inbound-commands.js`；`src/schedules.js` → `src/schedule-cron.js` | 串行队列/合并与斜杠命令分离；定时引擎与纯函数 Cron 分离 |
| 会话与出站 | `src/session.js`、`src/outbound.js`、`src/chunk.js`、`src/attachments.js`、`src/forward.js`、`src/tools.js` | 会话账本、`|||` 拟人分条、按会话图片缓存与 8 支核心工具 |
| 前端设置页 | `client-src/manifest.json`、`client-src/constants.js`、`client-src/styles.js`、`client-src/tab-overview-model.js`、`client-src/tab-schedules.js`、`client-src/tab-chat-rules.js`、`client-src/tab-proactive-advanced.js`、`client-src/index.js` → `client.js` | 4-Tab 无状态视图 + `StickySaveBar` + `/reset` 行内二次确认；由 `scripts/build-clients.mjs` 组装产物 `client.js` |

---

## 独立测试

在仓库根目录执行：

```powershell
pwsh -File scripts/test-plugins.ps1 -Plugin yunxi-qq-core
```
