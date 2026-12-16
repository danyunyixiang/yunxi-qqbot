# 更新日志（Changelog）

本文档记录 `yunxi-qqbot` 所有重要版本变更，格式参考 [Keep a Changelog](https://keepachangelog.com/zh-CN/1.1.0/)。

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
