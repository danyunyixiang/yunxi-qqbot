# 每次更新完成后标准作业清单（Update & Release Checklist）

> 面向**人类 30 秒速查**与 **AI 新会话收尾核对**。凡改动代码、模板、配置或定制上游 Fork（如 `dsh-mneme`），均按本清单执行，避免漏写日志、漏同步白名单或运行态未生效。

---

## 一、30 秒改动类型速查表

| 本次改了什么 | 必须执行的步骤（按顺序） |
| :--- | :--- |
| **仅改插件 JS / 单测** | `test-plugins` → 核销计划 & 写 `CHANGELOG` → `deploy` → `重启DSH(不断QQ).bat` → `doctor` → 主仓 `push` |
| **新增/修改热配置键** | 核对 **4 端白名单** → `test-plugins` → 核销计划 & 写 `CHANGELOG` → `deploy` → 重启 DSH → **主仓 + 私有仓**双 `push` |
| **修改 `persona.prefix` 提示词** | 确认人设 `mode: "append"` → `deploy -DryRun` → `deploy` → 重启 DSH → 聊天发 `/reset` → 写 `CHANGELOG` → `push` |
| **仅在网页控制台调参/改人设** | `capture` → 核对私有仓 `diff` →（改白名单则补 `deploy` + 重启 DSH）→ 私有仓 `push` |
| **改 `dsh-mneme` 或 `memory.db`** | **先 `backup-state`** → Fork 单测打 `.tgz` → 更新私有仓 `tarballPath` → `deploy` → 重启 DSH → `doctor` → 写 `CHANGELOG` → 三仓 `push` |
| **仅改文档（`README`/`docs`/`CHANGELOG`）** | `doctor`（隐私扫描 0 泄露）→ 主仓 `push`（无需重启 DSH） |

---

## 二、标准作业命令块（主仓根目录执行）

### 1. 开工前 & 动库前留底
- 先读 [`docs/PLANNED-CHANGES.md`](./PLANNED-CHANGES.md) 确认本次范围与防坑边界。
- 涉及改动 `memory.db`、缓存迁移或插件大改前，**必先打在线热备份**：
  ```powershell
  pwsh -NoProfile -File scripts/backup-state.ps1 -Label pre-update
  ```

### 2. 自动化门禁（全绿才可部署/提交）
```powershell
pwsh -NoProfile -File scripts/test-plugins.ps1
pwsh -NoProfile -File scripts/deploy.ps1 -DryRun
pwsh -NoProfile -File scripts/doctor.ps1
```
- 若改动了 `dsh-mneme` 等上游 Fork，同步在其独立仓库跑通全量单测。
- 关键防漏检查：
  - 新增/改热配置键 → 4 端必须一致：`src/config.js` + `client.js` + `scripts/capture.ps1` + 私有仓 `overrides/*.overrides.json.tmpl`。
  - 新增/改 AI 工具 → 同步 `*_TOOL_NAMES`、DSH `defineTool` DSL（扁平 `parameters`、显式 `additionalProperties`）与 `cordis.patch.yml.tmpl`。
  - 改 `persona.prefix` → 确认运行态 `memory/personas.json` 启用人设为 `"mode": "append"`（`"replace"` 会整段抹除 `persona.prefix`）。

### 3. 文档核销闭环（最容易漏！）
- [ ] 从 [`docs/PLANNED-CHANGES.md`](./PLANNED-CHANGES.md) 移除或标记核销已完成项。
- [ ] 在 [`CHANGELOG.md`](../CHANGELOG.md) 补写本次版本号、日期及「新增 / 变更与优化 / 修复」。
- [ ] 发行小版本/大版本时，同步更新根 `package.json` 及受影响插件 `plugins/*/package.json` 的 `version`。
- [ ] 如变更工具数、目录结构或遗留上游限制，同步更新 [`README.md`](../README.md) 或 [`docs/KNOWN-ISSUES.md`](./KNOWN-ISSUES.md)。

### 4. 部署、生效与回捕
```powershell
# 正式部署（默认不覆写热调参 state/*.overrides.json 与 memory/personas.json）
pwsh -NoProfile -File scripts/deploy.ps1
```
- **仅改插件/模板/提示词/`dsh-mneme`**：双击 `<RUNTIME_ROOT>\重启DSH(不断QQ).bat`（不断 QQ）。
- **改 NapCat 协议配置**：先双击 `停止QQ机器人.bat`，再双击 `启动QQ机器人.bat`。
- **改提示词或聊天习惯规则**：在对应私聊/群聊发送一次 `/reset`，清除旧会话上下文惯性。
- **网页控制台调过参后回捕**：
  ```powershell
  pwsh -NoProfile -File scripts/capture.ps1
  git -C "<PRIVATE_REPO>" diff
  ```
  （若改过私聊/群聊白名单，回捕后再跑一次 `deploy.ps1` 以同步 `dsh-mneme` 硬墙。）

### 5. 冒烟验证与多仓提交推送
- 在测试私聊/群聊做 1~2 分钟真机冒烟，确认日志无异常报错。
- 提交并推送受影响的仓库（确认 `.githooks/pre-commit` 输出 `[PRIVACY-SCAN OK]`）：
  ```powershell
  git status
  git add -A
  git commit -m "feat(...): ..."
  git push
  ```
  （如同步改动了私有仓 `yunxi-qqbot-private` 或 `dsh-mneme` Fork，一并 `commit & push`。）

---

## 三、AI 协作收尾硬性标准（Definition of Done）

当在任意新会话中要求 AI「按 `docs/UPDATE-CHECKLIST.md` 收尾」时，AI **必须逐条满足以下硬性条件**并如实回报，缺一不可：

1. **零泄露**：主仓所有新增/修改文件不含真实 QQ 号、群号、本机私有路径、私密记忆原文或密钥，且 `doctor.ps1` 隐私扫描为 `0 leaks`。
2. **全量绿灯**：`scripts/test-plugins.ps1` `failed=0`、`scripts/doctor.ps1` `FAIL=0`（改模板时附加 `deploy.ps1 -DryRun` 零未解析占位符；改 Fork 时附加 Fork 单测通过）。
3. **四端一致**：只要改动了热配置键，已核对 `config.js` / `client.js` / `scripts/capture.ps1` / 私有仓 `overrides/*.tmpl` 四端完全对齐。
4. **文档闭环**：已完成项已从 `docs/PLANNED-CHANGES.md` 核销，并已写入 `CHANGELOG.md`（必要时同步 `package.json` 与 `README.md`）。
5. **边界明确**：除非用户明确授权，绝不擅自重启线上服务、不覆盖热调参文件、不推送未审阅改动；若获授权部署/推送，须回报确切 commit hash、分支与命令结果。
