# 更新日志（Changelog）

本文档记录 `yunxi-qqbot` 所有重要版本变更，格式参考 [Keep a Changelog](https://keepachangelog.com/zh-CN/1.1.0/)。

## [2.0.0] - 2026-12-27

完成双插件后端零构建模块化拆分与消环（Phase 1）、零依赖前端组装与双面板 4-Tab 交互与视觉重构（Phase 2），以及 AI 代码导航层与仓库级契约门禁闭环（Phase 3）。

### 架构与后端模块化（Phase 1）

- **`yunxi-qq-core` 模块拆分（Facade 100% 兼容）**
  - `src/config.js` 拆分为纯叶节点 `src/config/schema.js`、`src/config/overrides.js`、`src/config/patch-yaml.js` 与顶层 `export *` Facade；`src/console-api.js` 拆出 `src/console/http-guard.js` 与 `src/console/model-catalog.js`。
  - `src/inbound.js` 拆出 `src/inbound-commands.js`（斜杠命令解析与群主权限校验）；`src/schedules.js` 拆出 `src/schedule-cron.js`（纯函数 Cron/周期时间计算）。
- **`yunxi-qq-media` 消环、拆包与静态守卫加固**
  - 抽出零内部依赖纯叶节点 `src/media-utils.js`，彻底消除 `stickers.js ↔ tts.js` 既有双向循环依赖并统一 `comfy.js` 引用。
  - 拆分 `src/tts.js` → `src/tts-wav.js` + `src/tts-voices.js`，`src/stickers.js` → `src/sticker-heal.js`，`src/config.js` → `src/config/schema.js`（纯叶节点）+ `src/config/overrides.js` + Facade。
  - 升级 `plugins/yunxi-qq-media/test/plugin-and-console.test.mjs` 静态扫描为递归遍历 `src/**/*.js`，确保新子目录全量覆盖安全与 `@deepseek-ai/*` 契约守卫。

### 前端拆包与双面板 4-Tab 交互升级（Phase 2）

- **零依赖组装管线与前缀隔离共享层**
  - 新增零依赖组装器 `scripts/build-clients.mjs`（支持 `--plugin` 并行单插件构建、`--check` 字节一致性校验、禁用 `import`/`export` 与 `useMemo`/`useRef`/`Fragment`、内置 `vm.Script` 语法校验，零新增 `devDependencies`）。
  - 新增 `scripts/client-shared/ui-primitives.js`（128 行，强制 `yqc-`/`yqm-` CSS 前缀隔离，提供统一顶部状态栏、全局反馈条、4-Tab 导航条、`StickySaveBar`、`apiRequest`、`ErrorBoundary` 与 `SwitchControl`）。
- **双面板视觉与配色深度美化（原生融合 DSHTavern 明暗主题）**
  - 基于宿主 `--dsw-alias-*` / `--dsw-shadow-*` / `--dsw-font-*` 令牌与 `color-mix(in srgb, ...)` 建立克制配色层；升级顶部状态栏柔和微渐变与在线呼吸光点、一级 4-Tab 凹槽式 Segmented Control 滑槽、统一 12px 圆角卡片/轻投影与 `backdrop-filter: blur(12px)` 毛玻璃吸底保存条，并同步对齐 `core` 默认模型微高亮、`/reset` 行内二次确认柔红胶囊、`media` 默认音色高亮卡及表情包细滚动条细节。
- **`设置 → QQ 通道`（`plugins/yunxi-qq-core/client-src/`）**
  - 拆分为 4 个纯无状态 Tab 视图（`总览与模型` / `定时任务` / `权限与聊天` / `主动与高级`）+ 顶部紧凑状态栏 + 顶置全局反馈条 + 底部吸底未保存操作条；硬墙健康态折叠为紧凑徽章、仅漂移时自动展开警告；活跃会话 `/reset` 升级为分行排版与**行内二次确认**（零 `window.confirm`）。
- **`设置 → QQ 富媒体`（`plugins/yunxi-qq-media/client-src/`）**
  - 拆分为 4 个纯无状态 Tab 视图（`总览与体检` / `语音与音色` / `表情包库` / `限流与缓存`）；合并重复连通性体检入口、按 `ttsBackend` 条件展开 Fish/Local 配置、新增表情包「全部 / 仅看异常」筛选并将 `_shared` 旧配额收入 `<details>`。
  - **修复 2 处现网 UI 缺陷**：修复 `localTtsTimeoutMs` 与 `fishDefaultVoiceId` 共用同一 `<label>` 的焦点 Bug；修正表情包「一键自愈」按钮主次视觉倒置（仅存在缺失/待修复时高亮主按钮）。

### 文档导航与仓库级契约守卫（Phase 3）

- 新增根目录 `AGENTS.md`（意图→文件路由表、验收命令、架构红线与扩展文档指针），更新双插件 `README.md` 内部模块分层表并修正既有过时条目，同步补充 `docs/UPDATE-CHECKLIST.md` 收尾提醒。
- 新增 `scripts/lib/repo-contracts.test.mjs` 并默认接入 `scripts/test-plugins.ps1`（指定 `-Plugin` 时跳过），自动校验 `scripts/build-clients.mjs --check` 产物字节一致与 `AGENTS.md`/插件 `README.md` 相对路径 0 死链。

## [1.2.2] - 2026-12-27

为 `yunxi-qq-core` 设置页控制台新增默认模型与思考强度热切换能力，并扩展热配置白名单至 52 键（`provider` / `model` / `reasoningEffort` 四端同步），新建与 `/reset` 重置会话立即生效。

### 新增

- **控制台默认模型与思考强度热切换（`yunxi-qq-core`）**
  - 四端热配置白名单同步新增 `provider`、`model`、`reasoningEffort`（`49 → 52` 键，顺序严格一致：`config.js`、`client.js`、`scripts/capture.ps1` 与私有仓 `qq-core.overrides.json.tmpl`）；保留 `preset`、凭据、地址与本地路径于严格禁写列表。
  - 新增受 `connection.requestRejection` 保护的 `GET /api/yunxi-qq-core/models` 接口：优先实时查询宿主 `ctx.llm`（`listProviders` / `listModels` / `resolveModelInfo`），依次降级回退 `ctx.modelCatalog` 与活动 Profile 的 `cordis.patch.yml`，返回服务商、模型、各模型支持的 `reasoningEfforts` 及宿主 `agentDefaultModel` 信息。
  - `设置 → QQ 通道` 新增「默认模型与思考强度」独立卡片（服务商 / 模型 / 思考强度三级联动、切换模型自动对齐支持档位、支持「跟随 DSH 全局默认」与「恢复冷配置默认」），保存后原子落盘并即时生效于后续新建与 `/reset` 重置会话；活跃会话账本与 `/status` 同步展示当前模型与思考强度。

## [1.2.1] - 2026-12-20

修正 `v1.2.0` 行级增量防抖与 DSH 宿主 `<system-reminder>` 覆盖替换语义冲突的问题，改为「置顶记忆进系统提示词 + 动态完整快照冷却节流」分层架构，并补齐 `dsh-mneme` `sleep` 模式的硬墙分桶隔离（对应 `dsh-mneme` Fork `0.18.1-qq.20261220.2`）。

### 新增

- **置顶记忆独立系统提示词分层（`dsh-mneme` `0.18.1-qq.20261220.2`）**
  - 新增配置开关 `pinnedInSystemSection`（默认 `false` 保持上游全兼容，冷模板 `cordis.patch.yml.tmpl` 显式开启 `true`）：开启后置顶记忆由 `dsh-mneme` 直接输出到动态求值的 `systemPrompt.section`（省略相对时间以稳定前缀缓存，增删改置顶次轮实时生效、未变零重发、永不被 `<system-reminder>` 覆盖）；`<system-reminder>` 按精确 ID 剔除已前置置顶，仅保留动态召回条目。
- **`sleep` 模式硬墙分桶隔离（`dsh-mneme` `src/dream/sleep.js`）**
  - 硬墙模式下（`strictScope && scopeHardWallWorkspaces` 非空），`sleep` 的规律提炼（Phase 4）与情感特质提炼（Phase 5）按硬墙工作区分桶独立扫描与落盘，新铸造或刷新的 `pattern` 强制写入对应 `workspace_scope` 与 `explicit` 标记，保留 `sleepModeEnabled` 与情感记忆功能同时彻底杜绝群聊规律穿透进私聊。
- **动态记忆刷新冷却热配置（`yunxi-qq-media`）**
  - 四端白名单同步新增 `reminderCooldownTurns`（默认 `3`，钳制 `0..20`，24 → 25 键）：`config.js`、`client.js`、`scripts/capture.ps1` 与私有仓 `qq-media.overrides.json.tmpl` 保持顺序完全一致。

### 修复与变更

- **重构 `<system-reminder>` 防抖为「完整动态快照 + 冷却节流」**：移除与宿主 `replaces earlier versions` 语义冲突的 `[记忆库增量补充]` 残缺单条补丁；放行路径一律输出完整原始动态快照，冷却期内（默认 3 轮）内容变化亦保持静音，满冷却且内容变化或执行 6 个记忆写工具/`compaction/end` 时立即放行完整新快照；保持 `await next()` 后执行时序。
- **运行态 `memory.db` 清理（先热备后执行）**：保留 `sleepModeEnabled`、`sleepAffectiveEnabled` 与 `injectRotationTurns=3` 不变，将历史 10 条无作用域 `sleep` `pattern` 按归属归位 4 条至对应硬墙 `explicit` 并归档 6 条重复项，活跃全局 `NULL` 条目归零；核销 `docs/KNOWN-ISSUES.md` 第 2 项观察记录。

## [1.2.0] - 2026-12-20

围绕媒体缓存按会话目录隔离、`dsh-mneme` `<system-reminder>` 行级增量防抖与硬墙总览隔离，以及 `persona.prefix` 记忆/分条提示词优化完成本轮加固（对应 `dsh-mneme` Fork `0.18.1-qq.20261220.1`）。

### 新增

- **生图与语音缓存按会话分目录与独立配额（`yunxi-qq-media`）**
  - `cache/generated/` 与 `cache/tts/` 升级为按会话隔离目录（`私聊_<uin>/`、`群_<gid>/`，无会话上下文回退 `_shared/`），文件名保留紧凑日期时间前缀并在目标会话目录内独立执行 LRU 裁剪，杜绝群聊生图/语音挤占私聊缓存。
  - 四端白名单同步新增 4 项热配置（`20 → 24` 键，顺序严格一致）：`maxPrivateGeneratedImages`（默认 `30`）、`maxGroupGeneratedImages`（默认 `15`）、`maxPrivateTtsCacheFiles`（默认 `30`）、`maxGroupTtsCacheFiles`（默认 `15`），均钳制于 `5..500`；保留旧键作为 `_shared` 回退兼容。
- **`<system-reminder>` 行级增量注入（`yunxi-qq-media`）**
  - `reminder-debounce.js` 升级为精准行级增量注入（`parseMemoryBlock` 区分结构/装饰行与多行记忆条目，覆盖中英文相对时间格式）：全命中时逐字节回填 `lastEmittedText` 令宿主跳过新提醒；仅出现新增条目时只输出 `[记忆库增量补充]` 增量行，不再每轮整块复读已发过的 pinned 与老记忆，与 `injectRotationTurns = 3` 互补无冲突；满 25 轮、`compaction/end` 或 6 个记忆写工具触发全量刷新。
- **`dsh-mneme` 硬墙模式 `autoDream` 分区隔离（Fork `0.18.1-qq.20261220.1`）**
  - 当开启 `strictScope` 且配置 `scopeHardWallWorkspaces` 时，`src/dream.js` 按硬墙工作区分桶独立执行巩固、总览生成与叙述，各区专属总览均携带对应 `workspace_scope` 与 `workspace_scope_source = 'explicit'`，杜绝私聊与群聊记忆混写进全局总览或跨区合并/覆写。

### 变更与优化

- **提示词与记忆召回参数同步（`templates/profile/cordis.patch.yml.tmpl`）**：
  - `dsh-mneme.injectRotationTurns` 默认值与面板对齐为 `3`；
  - `persona.prefix` 第 8 条补全 `memory_save` / `memory_pin` 当轮强触发规则，并明确禁止模型手填 `workspace_scope` / `agent_scope`；
  - `persona.prefix` 第 9 条强化私聊 `|||` 分条规则并补充简短示例，保持原有纯 `|||` 词法状态机不变。
- **文档轻量化与闭环**：将 `docs/UPDATE-CHECKLIST.md` 重构为开放式收尾自检雷达 + 3 条不变底线，核销 `docs/PLANNED-CHANGES.md` 已完成项并在 `docs/KNOWN-ISSUES.md` 补充 `sleep` 全局 `pattern` 观察记录。

### 修复

- 修复 `yunxi-qq-media/src/index.js` 在 `system-prompt/assemble` 中先于 `await next()` 将 `memory` 改名为 `memory-debounced`、导致上游 `dsh-mneme` 向量预取重算可能无法匹配 `entry.name === 'memory'` 的时序隐患；同步补全 `MEMORY_MUTATING_TOOLS` 缺失的 `memory_save` 与 `memory_pin`。
- 完成运行态旧日期缓存目录（`cache/generated/YYYY-MM-DD`、`cache/tts/YYYY-MM-DD`）清理，以及先热备后对运行态 `memory.db` 的精准数据整理（关闭跨群复读的 `profileFactsEnabled`、归档旧跨区全局总览、清理/归位根目录 `auto` 记忆与修复异常前缀自锁记录）。

## [1.1.0] - 2026-12-17

围绕合并转发解析与省流看图、按会话分目录图片缓存与去重、以及 `|||` 词法状态机拟人分条完成一轮稳定性加固与回归测试补齐（对应提交 `134e086`）。

### 新增

- **合并转发按需懒加载看图（`yunxi-qq-core`）**
  - 新增第 8 支核心工具 `qq_view_image`：合并转发展开时对内部图片一律仅渲染轻量占位 `[图片#f1]`（0 预下载、0 额外图片 token），由 AI 在需要时按编号按需加载；强制校验会话隔离边界与**单轮硬上限 3 张**（采用 `await` 前同步预占 + `try/finally` 失败退还机制，杜绝并行工具调用 TOCTOU 越界）。
  - 新增 [`docs/KNOWN-ISSUES.md`](./docs/KNOWN-ISSUES.md)、[`docs/UPDATE-CHECKLIST.md`](./docs/UPDATE-CHECKLIST.md) 与 [`docs/PLANNED-CHANGES.md`](./docs/PLANNED-CHANGES.md)，建立「待实施计划 → 更新验收清单 → 变更日志与已知问题」完整文档闭环。
- **按会话分目录入站图片缓存与双层去重（`yunxi-qq-core`）**
  - `cache/inbound/` 升级为按会话隔离目录（`私聊_<uin>/`、`群_<gid>/`），新增按会话目录独立 LRU 配额裁剪（热配置 `maxPrivateInboundImages` 默认 `200`、`maxGroupInboundImages` 默认 `80`），杜绝群聊刷图挤占私聊缓存。
  - 新增 **L1 进程内有界 LRU**（先过 SSRF 域名白名单校验，命中免重复下载 QQ CDN）+ **L2 SHA-256 内容寻址落盘**（`qq-<16hex>.<ext>`），复用旧图时同步 `utimes` 刷新 `mtime` 以兼容媒体工具按最新文件选图。
- **出站 `|||` 词法状态机拟人分条引擎（`yunxi-qq-core`）**
  - 新增独立词法扫描状态机（`chunk.js`），完整保护 Markdown 围栏代码块（含同行闭合后接新代码块）、行内反引号代码与 GFM 表格（含 1~3 短横分隔行），仅在非保护文本区按 `|||` 分条。
  - 新增 5 项分条热配置（`bubbleSplitEnabled`、`bubbleSplitInGroup`、`bubbleMaxParts`、`bubbleDelayMinMs`、`bubbleDelayMaxMs`），默认私聊开启、群聊关闭（关闭时强制剥离非代码区残留 `|||` 绝不裸露）、单次最多 3 气泡（超出或遇本轮配额不足时合并尾段绝不丢字）、气泡间 `400~1100ms` 随机拟人延迟。
  - 新增完整回归测试套件 `plugins/yunxi-qq-core/test/forward-media-cache.test.mjs` 与 `plugins/yunxi-qq-core/test/outbound-split.test.mjs`。

### 变更与优化

- **四端热配置白名单同步（42 → 49 键）**：`yunxi-qq-core` 的 `config.js`、`client.js` 控制台设置页、`scripts/capture.ps1` 及私有仓 `qq-core.overrides.json.tmpl` 保持严格 49 键顺序一致。
- **富媒体插件缓存卫生加固（`yunxi-qq-media`）**：`pruneCacheDir` 裁剪完成后自底向上清理空日期子目录（绝不误删根目录）；启动时安全清理 `cache/tmp` 孤儿残留；`qq_save_sticker` 与 `qq_tag_image` 省略 `path` 时优先查找当前会话对应的入站缓存子目录，防止跨会话误抓图片；冷模板显式透传 `inboundImageCacheDir`。
- **提示词与短聊排版收敛**：在 `templates/profile/cordis.patch.yml.tmpl` 补充 `|||` 拟人分条克制规则与 `qq_view_image` 按需看图指引；对 ≤ 300 字的非结构化短聊气泡自动折叠 `\n\n` 为单换行，阻断长会话空行漂移；系统/斜杠命令统一传 `noBubbleSplit: true` 豁免。

### 修复

- 修复 NapCat 嵌套合并转发因丢弃内联 `data.content` 后二次调用 `get_forward_msg` 必然失败的缺陷；同步兼容标准 OneBot `node` 节点与 `raw_message` 兜底、修复嵌套 `charCount` 双倍计费、升级展开失败日志为 `warn`、对机器人自身消息标注 `我自己(昵称)` 并去重 `[合并转发]` 重复头部。
- 修复群聊与私聊引用（reply）合并转发时 `quoteInfo` 丢弃 `forwards` 导致 AI 看不到转发内容的缺陷，并调整 `appendChatLog` 时机使展开内容单次准确写入当日聊天记录。
- 修复 `outbound.js` 同轮多段 `assistant/message` 硬拼 `\n\n` 二次注入空行的问题，以及 `sanitize.js` 中 `stripToolSentDuplicates` 未命中去重时误压平段落结构的不一致行为。

## [1.0.0] - 2026-12-16

首个正式发行版本，完成四域物理隔离重构、双自研解耦插件落地、全套 Windows 运维工具链与完整中文文档。

### 新增

- **四域物理隔离工作区与防泄密工程底座**
  - 建立 Public-Ready 主代码仓结构（`pnpm-workspace.yaml` 采用 `nodeLinker: hoisted`、`autoInstallPeers: false`），根 `package.json` 零 `@deepseek-ai/*` 依赖以杜绝 Dual-Package Hazard。
  - 新增可移植提交前钩子 `.githooks/pre-commit` 与 `scripts/lib/privacy-scan.ps1`，结合通用密钥/路径正则与动态本机私有规则拦截敏感信息泄漏（并对 `t5_tokenizer/tokenizer.json` 实施 SHA-256 精确锁定校验）。
  - 新增脱敏模板 `machine.example.json`、`.env.example`，隔离 DSH Profile 与 NapCat（OneBot 11 + `webui.json` 4 键 `127.0.0.1` 安全 patch）的 `${{VAR}}` 冷架构模板，以及 ComfyUI 3 套受管资产（含中文 `MODEL_MANIFEST.md`）与 MIT `anima-tagger` 技能包。
  - 新增全套 Windows 运维与验证脚本：`deploy.ps1`、`capture.ps1`、`doctor.ps1`、`test-plugins.ps1`、`bootstrap.ps1`、`bootstrap-tagger.ps1`、`backup-state.ps1`（Python `sqlite3` `VACUUM INTO` 在线一致热备份），以及按 Profile 精确隔离的启停脚本。
- **双自研插件（`yunxi-qq-core` + `yunxi-qq-media`）**
  - `plugins/yunxi-qq-core`：OneBot 11 正向 WebSocket 通道、按对象隔离工作区（`私聊_<uin>` / `群_<gid>`）、原子持久化会话账本（`state/sessions.json`）、纯内存群聊环形背景缓冲、引用原图下载（QQ CDN 防 SSRF）与合并转发限流展开（2 层/25 条/4000 字）、持久化定时引擎（`state/schedules.json`，含离线 Misfire 策略与永久清除支持）、自适应冷场主动开口、群聊全命令 `ownerIds` 权限隔离、外发清洗与 `auditOutbound()` 防泄密拦截、7 支精炼 AI 工具及原生 DSH `设置 → QQ 通道` 控制台。
  - `plugins/yunxi-qq-media`：顶层仅声明 `inject = ['tools']` 并可选动态挂载 `yunxiQq` 的富媒体插件，提供 8 支零 Shell 沙箱工具（Fish Audio S3 / 本地 Qwen3-TTS 双后端语音合成含纯 Node WAV 响度均衡、ComfyUI 回环校验生图归档、`qq_save_sticker` / `qq_list_stickers` / `qq_send_sticker` 表情包完整闭环、PixAI 打标与 MOSS/Anima 提示词工具）、`<system-reminder>` 防抖门卫、跨盘自愈 `healHashStickers()`、热保存即时 `reregisterTools()`、基于 DSH `credentials` 原子写入 `~/.dsh/.credentials.yaml` 的安全凭据接口及原生 `设置 → QQ 富媒体` 控制台。
  - 新增完整后端与前端契约单测套件（`scripts/test-plugins.ps1` 全绿）及独立中文插件文档。

### 变更与优化

- **薄壳 `.bat` 启动器交互优化**：`scripts/deploy.ps1` 生成的 3 个薄壳启动器在执行成功（退出码 `0`）后自动倒计时 5 秒关闭窗口（`timeout /t 5 /nobreak >nul`），执行失败时保留 `pause` 方便查看报错。
- **中文文档体系**：全面重写主仓 `README.md`、`CHANGELOG.md`、`MODEL_MANIFEST.md`、双插件独立 `README.md` 及私有仓说明文档。

### 修复（实机宿主切换阶段闭环）

- 修复真实 DSHTavern 运行时下的工具 Author-Schema DSL 对齐、Cordis v4 `Service` 子上下文属性继承（`Symbol` 替代 `#private`）与 `ForkScope` 安全释放、`@deepseek-ai/schemastery` 默认导入、`dsh-app-boot` 所需的 `@deepseek-ai/dsh-llm` peer 声明、凭据 `envName` 白名单防越权校验、群聊合并队列多发送者 `ownerIds` 校验、`[System.IO.File]::Replace` 空参数编组，以及部署时对旧 Profile 残留孤儿 Junction 的安全非递归解绑。
