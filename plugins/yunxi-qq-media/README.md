# `yunxi-qq-media`

面向 **DeepSeek Harness (DSH)** 的解耦富媒体与表情包闭环插件，涵盖 Fish Audio S3 / 本地 Qwen3-TTS 双后端语音合成、ComfyUI 生图安全归档、表情包收藏/查询/发送闭环、PixAI 图像打标与 MOSS/Anima 提示词工具、防抖门卫、跨盘自愈，以及安全对接 DSH 凭据体系的 `设置 → QQ 富媒体` 控制台。

---

## 架构特点

- **可独立安装、零强耦合**：顶层仅声明 `export const inject = ['tools']`，绝不将 `yunxiQq` 写入顶层 `inject`（防止独立安装时永久 pending）；内部通过 `ctx.inject(['yunxiQq'], ...)` 可选动态联动发图/发语音与限流器，彻底移除旧版 800ms 配置文件轮询。
- **全程无 Shell 沙箱安全**：所有外部工具调用均采用 `execFile`（`shell: false`），杜绝命令注入；ComfyUI 抓图严格校验回环地址（`127.0.0.1` / `localhost` / `::1`）与路径穿越。
- **零硬编码与跨盘自愈**：全部路径、音色表与服务地址均由配置注入；内置增强版 `healHashStickers()`，在迁移盘符或修复旧哈希文件名时可按文件名自动重建 `表情包收藏.json` 绝对路径并原子写回。
- **零明文密钥架构**：配置 Schema 与 `state/qq-media.overrides.json` 中彻底移除 `fishApiKey` 字段；Fish API Key 全程经 DSH 官方 `ctx.credentials`（`describe` / `set` / `unset`）托管在 `~/.dsh/.credentials.yaml`。

---

## AI 工具清单（8 支）

| 工具名 | 作用说明 |
| :--- | :--- |
| `qq_tts_speak` | 双后端语音合成：支持 **Fish Audio S3**（429 指数退避重试、代理配置、mp3/opus `volumeDb` 透传）与 **本地 Qwen3-TTS**；内置纯 Node.js 零依赖 WAV 响度均衡；音色清单随热保存实时刷新进工具描述 |
| `qq_fetch_comfy_image` | 从本机回环 ComfyUI 拉取生成图片并安全归档至 `generatedImageDir` |
| `qq_save_sticker` | 收藏表情包：白名单源目录覆盖 `runtimeRoot/{cache,workspace,memes}` **与 `join(dshHome, "attachments")`**，通过二进制魔数自动修正后缀，中文名与标签原子写入 `workspace/表情包收藏.json` |
| `qq_list_stickers` | 列出已收藏表情包的名称、标签与文件可用状态，支持关键词过滤 |
| `qq_send_sticker` | 按名称发送已收藏表情包：**精确名称优先 → 唯一子串/标签模糊匹配 → 命中多条时返回候选列表由 AI 重选（绝不盲发错图）**；若未挂载 `yunxiQq` 服务则返回清晰提示与本地文件路径 |
| `qq_compile_moss_layout` | 编译 MOSS 排版与分镜结构化提示词，完全兼容 `dsh-comfyui` 技能契约 |
| `qq_tag_image` | 调用本地 PixAI Tagger（`execFile`，无 Shell）反推图片标签 |
| `qq_validate_anima_prompt` | 校验 Anima 提示词格式与 `t5_tokenizer` 精确 Token 长度（使用系统/运行态临时目录，零硬编码） |

---

## 行为治理与缓存维护

- **`<system-reminder>` 防抖门卫**：通过 `enableReminderDebounce`、`reminderCooldownTurns`（冷却轮数，默认 `3`）与 `reminderRefreshTurns` 控制完整动态快照的冷却节流与强制刷新，减少长对话中的重复系统注入。
- **自动缓存裁剪**：按会话隔离目录的独立配额（`maxPrivateTtsCacheFiles` / `maxGroupTtsCacheFiles` / `maxPrivateGeneratedImages` / `maxGroupGeneratedImages`）及 `_shared` 兜底配额（`maxTtsCacheFiles` / `maxGeneratedImages`）自动执行 LRU 裁剪，避免运行目录无限膨胀。
- **热刷新工具描述（`reregisterTools()`）**：在控制台修改音色表、默认音色或 TTS 后端并保存后，后端显式触发 `reregisterTools()`，AI 无需重启即可立刻看到最新音色列表。

---

## 设置页控制台与凭据安全

前端 `client.js` 注册至 DSH 原生 **设置 → QQ 富媒体**（外层包裹 React `ErrorBoundary`，后端调用 `settings.configure({ auto: false }, ctx.fiber)` 关闭重复自动表单）。控制台提供：

- TTS 后端切换（Fish S3 / Local Qwen3-TTS）与动态多音色表编辑器；
- **安全凭据面板**：通过 `GET /api/yunxi-qq-media/credential` 仅回显 `{ envName, configured, source, masked }`（绝不下发明文），通过 `POST /api/yunxi-qq-media/credential` 原子写入或清除 `~/.dsh/.credentials.yaml`，并强校验 `envName` 仅允许冷配置 `fishApiKeyEnv` 或匹配 `^FISH_[A-Z0-9_]+$`（彻底封堵跨服务密钥越权读写）；
- 代理、超时、发图限流、分会话缓存配额与防抖冷却轮数（`reminderCooldownTurns`）调参（25 项严格白名单，拒绝 `fishApiKey` 与一切路径字段）；
- 表情包库概览与一键 `healHashStickers()` 自愈按钮；
- ComfyUI / PixAI Tagger / TTS 一键连通性体检面板。

### 控制台 API（全路由走 `connection.requestRejection` + 写接口强校验 `sameOrigin` & ≤ 1 MiB）

- `GET /api/yunxi-qq-media/overrides` / `POST /api/yunxi-qq-media/overrides`
- `GET /api/yunxi-qq-media/credential` / `POST /api/yunxi-qq-media/credential`
- `GET /api/yunxi-qq-media/stickers` / `POST /api/yunxi-qq-media/stickers/heal`
- `POST /api/yunxi-qq-media/health`

---

## 内部模块分层与依赖方向

| 层级 | 文件 | 职责与依赖边界 |
| :--- | :--- | :--- |
| 纯叶节点 | `src/media-utils.js`、`src/config/schema.js` | 零内部依赖：前者承载日期/会话目录/图片魔数工具（彻底消除 `stickers.js ↔ tts.js` 环），后者承载 25 键白名单与 Schemastery `Config` |
| 配置层 | `src/config.js` → `src/config/schema.js`、`src/config/overrides.js` | `src/config.js` 为 `export *` Facade；`overrides.js` 仅依赖 `schema.js` 与 `src/atomic-fs.js` |
| 语音合成 | `src/tts.js` → `src/tts-wav.js`、`src/tts-voices.js` | 编排 Fish S3 / 本地 Qwen3-TTS；WAV 响度均衡与凭据/音色解析独立成纯模块 |
| 表情包与生图 | `src/stickers.js` → `src/sticker-heal.js`；`src/comfy.js` | 表情包收藏/发送与跨盘哈希自愈解耦；统一复用 `src/media-utils.js` |
| 入口与治理 | `src/index.js`、`src/http-console.js`、`src/tools.js`、`src/prompt-tools.js`、`src/reminder-debounce.js` | 可选 `yunxiQq` 联动、控制台 API、8 支媒体工具与 `<system-reminder>` 防抖门卫 |
| 前端设置页 | `client-src/manifest.json`、`client-src/constants.js`、`client-src/styles.js`、`client-src/tab-overview-health.js`、`client-src/tab-tts-voices.js`、`client-src/tab-stickers.js`、`client-src/tab-limits-debounce.js`、`client-src/index.js` → `client.js` | 4-Tab 无状态视图 + `StickySaveBar`；由 `scripts/build-clients.mjs` 组装产物 `client.js` |

---

## 独立测试

在仓库根目录执行：

```powershell
pwsh -File scripts/test-plugins.ps1 -Plugin yunxi-qq-media
```
