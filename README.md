# yunxi-qqbot

基于 **DeepSeek Harness (DSH)** 的自托管 QQ 聊天机器人工程套件，采用 **四域物理隔离 + 双自研解耦插件 + 冷热分层持久化** 架构，将开源代码、私有配置、本机密钥与运行态数据彻底解耦，兼顾零隐私泄漏、一键换机复现与高频调参体验。

---

## 核心特性

- **双自研插件彻底解耦**：
  - [**`yunxi-qq-core`**](./plugins/yunxi-qq-core/README.md)：独立可复用的 OneBot 11 QQ 通道插件，内置按对象工作区隔离（`私聊_<uin>` / `群_<gid>`）、原子持久化会话账本、纯内存群聊环形背景缓冲、按会话去重的入站图片缓存、引用原图与合并转发按需展开（含懒加载 `qq_view_image`）、`|||` 词法状态机拟人分条、支持离线 Misfire 策略的持久化定时引擎、自适应冷场主动开口、8 支精炼 AI 工具，以及原生 DSH `设置 → QQ 通道` 控制台。
  - [**`yunxi-qq-media`**](./plugins/yunxi-qq-media/README.md)：可独立安装的富媒体与表情包闭环插件，提供 Fish Audio S3 / 本地 Qwen3-TTS 双后端语音合成（纯 Node.js 零依赖 WAV 响度均衡 + mp3/opus `volumeDb` 透传）、ComfyUI 生图归档、表情包收藏/列表/发送完整闭环、PixAI 打标与 Anima/MOSS 提示词工具、防抖门卫、跨盘自愈，以及安全对接 DSH `credentials` 的 `设置 → QQ 富媒体` 控制台。
- **冷热分层与单向渲染**：
  - **冷架构层**由 `${{VAR}}` 模板 + 私有机器配置表 + 本机 `.env.local` 通过 `deploy.ps1` 单向渲染；`dsh-mneme` 的 `scopeHardWallWorkspaces` 自动由白名单派生，杜绝手写漂移。
  - **热调参层**（`state/*.overrides.json`、`memory/personas.json`）在控制台实时热保存、原子落盘（`tmp + fsync + rename`），`deploy.ps1` 默认绝不覆写；`capture.ps1` 经严格字段白名单确定性回捕至私有仓。
- **严格安全与隔离护栏**：
  - 独立 DSH Profile 隔离运行，启停脚本按精确 Profile 路径过滤进程，绝不误伤工作用 DSH Profile 或其他本机服务。
  - 控制台复用 DSH 官方 `webServer.register` 与 `connection.requestRejection` 登录鉴权围栏，全写接口强校验同源（`Origin`/`Host`/`Sec-Fetch-Site`）及 ≤ 1 MiB 请求体上限，绝不另开裸奔端口或开放通配 CORS。
  - 凭据托管至 `~/.dsh/.credentials.yaml`，配置表与热参数中零明文密钥；内置可移植 `.githooks/pre-commit` 与 `privacy-scan.ps1` 双重防泄密门禁。
- **开箱即用的资产与运维脚本**：
  - 内置 3 套 ComfyUI 受管工作流与技能（按 `workflow.id` 增量原子合并，不碰运行态状态文件）及完整 MIT `anima-tagger` 技能包（含 SHA-256 锁定校验的 `t5_tokenizer/tokenizer.json`，排除大体积模型权重）。
  - 配套 Python 标准库 `sqlite3` `VACUUM INTO` 在线一致热备份、秒级 `doctor.ps1` 体检、无 Dual-Package Hazard 的 Node 单元测试框架与换机自举脚本。

---

## 架构总览：四域物理隔离

```mermaid
flowchart LR
    subgraph R1["1. 主代码仓 yunxi-qqbot（Public-Ready）"]
        P1["plugins/yunxi-qq-core<br/>QQ 通道 · 定时引擎 · 设置页"]
        P2["plugins/yunxi-qq-media<br/>TTS · 表情包闭环 · 生图打标 · 设置页"]
        T1["templates/（${{VAR}} 冷架构模板）"]
        A1["assets/（ComfyUI 3 套资产 + anima-tagger）"]
        S1["scripts/（deploy / capture / backup / doctor / test）"]
    end

    subgraph R2["2. 私有数据仓 yunxi-qqbot-private（严格 Private）"]
        M1["machines/&lt;machine&gt;.json（路径/端口/QQ/LLM/音色）"]
        M2["overrides/（严格白名单热参数基线）"]
        M3["personas.json.tmpl（路径变量化人设卡）"]
    end

    subgraph SEC["3. 本机高敏凭据（永不入任何 Git）"]
        K1[".env.local（OneBot / NapCat Token）"]
        K2["~/.dsh/.credentials.yaml（LLM / Fish API Key）"]
    end

    subgraph RUN["4. 运行态宿主与沙箱（无 .git）"]
        DSH["~/.dsh/profiles/&lt;profile&gt;/<br/>~/.dsh/data/dsh-comfyui/（增量合并）<br/>~/.dsh/skills/anima-tagger/（子目录 Junction）"]
        BOT["&lt;RUNTIME_ROOT&gt;/<br/>state/ · memory/ · workspace/ · cache/ · 薄壳 .bat"]
        NAP["NapCat（onebot11_&lt;uin&gt;.json + webui.json 4 键加固）"]
    end

    R1 -->|deploy.ps1 单向渲染| RUN
    R2 -->|通过 .robot-local.json 指针读取| RUN
    SEC -->|仅本机注入 Token / credentials API| RUN
    BOT -.->|capture.ps1 严格白名单回捕| R2
```

| 域 | 职责边界 | Git 管理方式 |
| :--- | :--- | :--- |
| **主代码仓**（本仓） | 双自研插件、冷架构模板、受管媒体资产、工程脚本与单测 | 历史 100% 洁净，随时可公开 |
| **私有数据仓** | 机器路径/端口、QQ 白名单、私有 LLM 网关、音色表、热参数基线、人设模板 | **严格 Private，永不公开**（且不存明文密钥） |
| **本机高敏凭据** | `.env.local`（OneBot/WebUI Token）与 `~/.dsh/.credentials.yaml`（API Key） | **永不入库** |
| **运行态与记忆沙箱** | SQLite 记忆库、`state/*.json`、聊天记录、表情包、缓存、3 个薄壳 `.bat` | **永不入库**，走 `backup-state.ps1` 在线一致快照 |

---

## 目录结构

```text
yunxi-qqbot/
├── plugins/
│   ├── yunxi-qq-core/          # 独立 QQ 通道 + 定时引擎 + 控制台插件（详见插件 README）
│   └── yunxi-qq-media/         # 独立富媒体 + TTS + 表情包闭环插件（详见插件 README）
├── templates/
│   ├── profile/                # DSH Profile 冷模板（package.json / cordis.patch.yml 等）
│   └── napcat/                 # NapCat OneBot 11 模板与 webui.json 4 键安全 patch 模板
├── assets/
│   ├── dsh-comfyui/            # 3 套受管 ComfyUI 工作流、技能目录与 MODEL_MANIFEST.md
│   └── skills/anima-tagger/    # 完整 MIT anima-tagger 技能包（含 t5_tokenizer）
├── scripts/
│   ├── lib/                    # config-loader.ps1 / privacy-scan.ps1 / dsh-test-loader.mjs
│   ├── bootstrap.ps1           # 新机自举入口
│   ├── bootstrap-tagger.ps1    # PixAI Tagger 环境自举（强制 Python 3.11/3.12）
│   ├── deploy.ps1              # 冷架构渲染、依赖安装与安全增量部署
│   ├── capture.ps1             # 运行态热参数与人设白名单回捕
│   ├── backup-state.ps1        # Python sqlite3 VACUUM INTO 在线热备份
│   ├── doctor.ps1              # 秒级全链路健康与隐私体检
│   ├── test-plugins.ps1        # 双插件与加载器全量单测
│   ├── start-qq-bot.ps1        # 启动 NapCat + 独立 DSH Profile
│   ├── stop-qq-bot.ps1         # 精确停止当前 Profile（不伤其他 Profile）
│   └── restart-dsh-only.ps1    # 不断 QQ 仅重启 DSH 宿主
├── docs/
│   ├── UPDATE-CHECKLIST.md     # 每次更新完成后标准作业清单（含 AI DoD）
│   ├── PLANNED-CHANGES.md      # 待实施变更计划与规格书（脱敏）
│   └── KNOWN-ISSUES.md         # 已知上游限制与待跟进问题记录
├── .githooks/pre-commit        # 可移植提交前隐私拦截钩子
├── machine.example.json        # 私有机器配置表脱敏示例
├── .env.example                # 本机 Token 变量示例
├── pnpm-workspace.yaml         # nodeLinker: hoisted，零 @deepseek-ai/* 根依赖
├── CHANGELOG.md                # 中文变更日志
└── README.md                   # 本文档
```

---

## 环境要求

- **操作系统**：Windows 10 / 11，PowerShell 7+（兼容 Windows PowerShell 5.1）
- **核心宿主**：DeepSeek Harness（DSHTavern / DSH CLI，内置 Node.js v22+/v24+ 与 `pnpm@11.x`）
- **QQ 协议端**：NapCat.Shell（OneBot 11 正向 WebSocket）
- **可选扩展**：
  - Python 3.10+（用于 `backup-state.ps1` 的 `sqlite3` `VACUUM INTO` 热备份）
  - Python **3.11 或 3.12**（用于 `anima-tagger` GPU/CPU 虚拟环境；`bootstrap-tagger.ps1` 会主动拒绝不兼容的 Python 3.14+）
  - ComfyUI `v0.44.1+`（如需 AI 生图工作流，模型清单见 [MODEL_MANIFEST.md](./assets/dsh-comfyui/MODEL_MANIFEST.md)）

---

## 快速开始（新机部署 / 换机迁移）

### 1. 准备双仓与本地配置指针

```powershell
# 克隆主代码仓与你的私有数据仓
git clone <你的主仓地址> yunxi-qqbot
git clone <你的私有数据仓地址> yunxi-qqbot-private
cd yunxi-qqbot

# 启用提交前隐私扫描钩子
git config core.hooksPath .githooks
```

在主仓根目录创建本地被 `.gitignore` 忽略的两个文件：

1. **`.robot-local.json`**（指向你的私有仓与当前机器名）：
   ```json
   {
     "privateRepoPath": "<私有数据仓绝对路径>",
     "machine": "main-pc"
   }
   ```
2. **`.env.local`**（复制自 [`.env.example`](./.env.example)，仅填本机 Token）：
   ```env
   ONEBOT_ACCESS_TOKEN=你的OneBot访问令牌
   NAPCAT_WEBUI_TOKEN=你的NapCatWebUI令牌
   ```

私有仓中的 `machines/<machine>.json` 结构可完整参考 [`machine.example.json`](./machine.example.json)。LLM API Key 与 Fish Audio API Key 统一通过 DSH 凭据体系写入 `~/.dsh/.credentials.yaml`（或在启动后于 **设置 → QQ 富媒体** 凭据面板中安全录入），严禁写入任何 Git 仓库。

### 2. 自举依赖与（可选）PixAI Tagger 环境

```powershell
# 校验配置、安装主仓 ws 依赖并检查钩子（严禁在主仓安装 @deepseek-ai/*）
pwsh -File scripts/bootstrap.ps1

# 如需本地 PixAI 图像打标环境（强制探测 Python 3.11/3.12 并按序建立子目录 Junction）
pwsh -File scripts/bootstrap-tagger.ps1
```

### 3. 演练、体检与正式部署

```powershell
# 1. 运行全量插件单测
pwsh -File scripts/test-plugins.ps1

# 2. 预演冷架构渲染（确认零未解析 ${{VAR}} 占位符、零现网写入）
pwsh -File scripts/deploy.ps1 -DryRun

# 3. 正式部署（单向渲染 Profile、C 盘内置 pnpm 装包、增量合并 ComfyUI、安全迁移 tagger、写入 3 个薄壳 .bat）
pwsh -File scripts/deploy.ps1

# 4. 运行秒级体检
pwsh -File scripts/doctor.ps1
```

部署完成后，直接双击运行目录生成的 **`启动QQ机器人.bat`** 即可拉起 NapCat 与独立 DSH Profile；启动器在执行成功后会于 5 秒后自动关闭窗口，出错时则暂停保留日志便于排查。

---

## 日常 4 条极简工作流

1. **修改插件代码 / 冷架构模板 / 工程脚本**：
   ```powershell
   pwsh -File scripts/test-plugins.ps1
   pwsh -File scripts/deploy.ps1
   # 双击运行目录的「重启DSH(不断QQ).bat」即时生效
   git add -A && git commit -m "..." && git push
   ```
2. **在 Web 控制台或人设页调参**：
   - 在 DSH 的 **设置 → QQ 通道** / **设置 → QQ 富媒体** 保存参数，立即原子写入 `state/*.overrides.json` 并热生效（富媒体插件自动调用 `reregisterTools()` 刷新 AI 音色工具描述）；
   - 调满意后回捕至私有仓并核对 diff：
     ```powershell
     pwsh -File scripts/capture.ps1
     git -C <私有仓路径> diff
     ```
   - 若修改了私聊/群聊白名单，回捕后再跑一次 `deploy.ps1` 即可同步更新 `dsh-mneme` 的 `scopeHardWallWorkspaces` 硬墙隔离。
3. **升级定制上游依赖（如 `@modusensus/dsh-mneme`）**：
   - 在独立 Fork 中打带构建后缀的 `.tgz` → 更新私有仓 `machines/<machine>.json` 的 `mneme.tarballPath` → 执行 `scripts/deploy.ps1`。
4. **定期快照 / 大改前留底**：
   ```powershell
   pwsh -File scripts/backup-state.ps1
   ```
   自动使用 Python `sqlite3`（`mode=ro` + `PRAGMA busy_timeout = 10000` + `VACUUM INTO` + `PRAGMA integrity_check`）对记忆库、人设、`state/`、表情包、聊天记录与 `cordis.patch.yml` 打一致热快照。

---

## 工程脚本速查

| 脚本 | 核心用途 | 常用参数 |
| :--- | :--- | :--- |
| `scripts/deploy.ps1` | 冷架构单向渲染与全量部署 | `-DryRun`、`-OutPreviewDir`、`-DeployOverrides`、`-DeployPersonas`、`-FreshSessions`、`-SkipInstall`、`-SkipNapCat`、`-SkipComfyUi`、`-SkipTagger` |
| `scripts/capture.ps1` | 严格白名单纯 JSON 回捕至私有仓 | `-DryRun`、`-Machine <name>` |
| `scripts/doctor.ps1` | 秒级健康、隐私与硬墙一致性体检 | `-Deep`（开启大体积模型权重全字节 SHA-256 校验） |
| `scripts/test-plugins.ps1` | 双插件与 DSH 加载器单测 | `-Plugin <name>`、`-Filter <keyword>` |
| `scripts/backup-state.ps1` | SQLite 在线一致热备份 + 资产打包 | `-Label <tag>` |
| `scripts/bootstrap.ps1` | 新机依赖与环境检查 | `-DryRun`、`-WithTagger` |
| `scripts/bootstrap-tagger.ps1` | PixAI Tagger 虚拟环境与子目录 Junction 自举 | `-DryRun`、`-RebuildVenv`、`-PythonExe <path>` |
| `scripts/start-qq-bot.ps1` | 拉起 NapCat 与独立 DSH Profile | `-SkipNapCat`、`-SkipDsh`、`-WithLocalTts` |
| `scripts/stop-qq-bot.ps1` | 按 Profile 精确停止进程（隔离其他 Profile） | `-SkipNapCat`、`-SkipDsh` |
| `scripts/restart-dsh-only.ps1` | 保持 NapCat 在线仅重启 DSH | `-Machine <name>` |

---

## 安全与跨插件契约设计

- **记忆人类源白名单**：`yunxi-qq-core` 对真实人类 QQ 消息严格写入 `source: { kind: 'user' }`，确保 `dsh-mneme` 的召回、蒸馏、快照与日记链路正常触发；对主动开口、定时触发、上下文交接统一写入 `source: { kind: 'plugin:yunxi-qq', form: 'notice' }`，彻底防止系统提示污染长期记忆。
- **防 Dual-Package Hazard**：主仓根 `package.json` 严禁安装任何 `@deepseek-ai/*` 依赖，插件单测通过 `scripts/lib/dsh-test-loader.mjs`（Node `module.register()` hook）注入轻量 mock shim，与真实 DSH 运行时完全隔离。
- **零明文凭据与提交前门禁**：`.githooks/pre-commit` 在每次提交前自动调用 `scripts/lib/privacy-scan.ps1 -Staged`，结合通用密钥/路径正则与动态读取的本机私有规则拦截任何意外泄漏。
- **强杀安全原子落盘**：`state/sessions.json`、`state/schedules.json`、`state/*.overrides.json`、`workspace/表情包收藏.json` 均采用 `tmp + fsync + rename` 立即原子写，确保强杀进程也不会产生 0 字节损坏文件。

---

## 进阶文档

- [`plugins/yunxi-qq-core/README.md`](./plugins/yunxi-qq-core/README.md) — QQ 通道、定时引擎、斜杠命令与设置页控制台详细文档
- [`plugins/yunxi-qq-media/README.md`](./plugins/yunxi-qq-media/README.md) — TTS、表情包闭环、生图打标、凭据安全与控制台详细文档
- [`assets/dsh-comfyui/MODEL_MANIFEST.md`](./assets/dsh-comfyui/MODEL_MANIFEST.md) — ComfyUI 3 套受管工作流所需模型权重与自定义节点清单
- [`docs/UPDATE-CHECKLIST.md`](./docs/UPDATE-CHECKLIST.md) — 每次更新完成后的速查表、命令块、核销闭环与 AI 收尾硬性标准
- [`docs/PLANNED-CHANGES.md`](./docs/PLANNED-CHANGES.md) — 待实施变更计划与规格书（脱敏，完工后核销入 `CHANGELOG.md`）
- [`docs/KNOWN-ISSUES.md`](./docs/KNOWN-ISSUES.md) — 已知上游限制与待跟进问题记录
- [`CHANGELOG.md`](./CHANGELOG.md) — 版本变更记录
