# 待实施变更计划（Planned Changes）

> 本文档记录**已拍板但尚未施工**的下一阶段改动规格。顶部供人类 30 秒速览，下半部供 AI 新会话直接按规格施工与验收。  
> **生命周期闭环**：每项施工验收完成后，按 [`docs/UPDATE-CHECKLIST.md`](./UPDATE-CHECKLIST.md) 从本页核销并迁入 [`CHANGELOG.md`](../CHANGELOG.md)。  
> **脱敏约定**：主仓文档严禁写入真实 QQ 号、群号、本机绝对路径或私密记忆原文；涉及运行态数据清理/修复的条目一律写成可执行的通用匹配规则。

---

## 一、30 秒计划总览（目标版本：`v1.2.0`）

| 编号 | 改动主题 | 涉及仓库 | 风险等级 | 状态 |
| :---: | :--- | :--- | :---: | :---: |
| **P1** | `generated` 与 `tts` 改按会话分目录 + 更小独立上限 + 清旧日期目录 | `yunxi-qqbot` / `yunxi-qqbot-private` / 运行态缓存 | 低 | 待实施 |
| **P2** | `<system-reminder>` 每轮召回重复治理（行级增量防抖 + 时序修复 + 过滤前置） | `yunxi-qqbot` / `dsh-mneme` / 运行态配置 | **高（重点防 Bug）** | 待实施 |
| **P3** | 堵死私聊 ↔ 群聊记忆串台（不拆双套全局配置架构） | `dsh-mneme` / 运行态 `memory.db` | 中 | 待实施 |
| **P4** | 最小改动缓解记忆工具惰性 + 修复自锁作用域记录 | `yunxi-qqbot` / 运行态 `memory.db` | 低 | 待实施 |
| **P5** | 保持纯 `|||` 词法分条不变，仅强化提示词醒目度与短例 | `yunxi-qqbot` | 低 | 待实施 |

---

## 二、AI 可执行详细规格书

### P1：`generated` 与 `tts` 按会话分目录 + 独立小上限裁剪

- **目标**：与 `cache/inbound/` 对齐，杜绝群聊生图/语音挤占私聊缓存，同时收紧占用体积。
- **涉及文件**：
  - `plugins/yunxi-qq-media/src/tools.js`（`qq_tts_speak`、`qq_fetch_comfy_image` 接入第 2 参 `exec`，更新工具文案“按日期归档”→“按会话归档”）
  - `plugins/yunxi-qq-media/src/comfy.js`、`plugins/yunxi-qq-media/src/tts.js`
  - `plugins/yunxi-qq-media/src/config.js`、`plugins/yunxi-qq-media/client.js`
  - `scripts/capture.ps1`（`$MediaAllowedKeys` 20 → 24 键）
  - 私有仓 `overrides/qq-media.overrides.json.tmpl`
  - `plugins/yunxi-qq-media/test/{tts-and-comfy,plugin-and-console,client-contract}.test.mjs`
- **已拍板方案**：
  1. 复用 `stickers.js` 中的 `resolveSessionPeerDirName({ exec, yunxiQq })`，落盘路径改为 `join(baseDir, peerDir || '_shared')`（即 `私聊_<uin>/`、`群_<gid>/`，无会话上下文回退 `_shared/`）。
  2. 文件名保留紧凑日期时间前缀 `${YYYYMMDD}-${HHmmss}-${slug}${ext}`，不套双层子目录；裁剪改为 `pruneCacheDir(targetPeerDir, peerLimit, EXTS)` 按会话目录独立 LRU。
  3. 4 端同步新增 4 项热配置键（保留旧键 `maxGeneratedImages` / `maxTtsCacheFiles` 兼容 `_shared` 回退）：
     - `maxPrivateGeneratedImages`：默认 `30`
     - `maxGroupGeneratedImages`：默认 `15`
     - `maxPrivateTtsCacheFiles`：默认 `30`
     - `maxGroupTtsCacheFiles`：默认 `15`
  4. 运行态清理（已获授权）：直接删除 `<RUNTIME_ROOT>/cache/generated/YYYY-MM-DD` 与 `<RUNTIME_ROOT>/cache/tts/YYYY-MM-DD` 旧日期目录。
- **验收标准**：私聊与群聊各自独立裁剪互不挤占；4 端 24 键顺序一致；原有图片/语音发送与表情包白名单校验无回归。

---

### P2：`<system-reminder>` 记忆每轮重复召回治理（高风险 · 重点防 Bug）

- **背景与实证根因**：
  1. 现有 `reminder-debounce.js` 只要命中任意 1 条新记忆就整块重吐（pinned + 老记忆全部复读），与面板开启的轮换机制正面冲突；
  2. `yunxi-qq-media/src/index.js` 在 `await next()` 之前将 `memory` 改名为 `memory-debounced`，存在破坏 `dsh-mneme` 向量预取重算（查找 `entry.name === 'memory'`）的时序隐患；
  3. `dsh-mneme/src/service.js` 在 `strictScope` 过滤之前即按 `poolSize` 提前截断，异区记忆吃空候选池导致轮换被迫回填旧条目；
  4. 面板 `profileFactsEnabled: true` 导致 `<user-settings>` 与记忆块同帧三连重复（且跨群串台）。
- **涉及文件**：
  - `plugins/yunxi-qq-media/src/reminder-debounce.js`、`plugins/yunxi-qq-media/src/index.js`
  - `plugins/yunxi-qq-media/test/plugin-and-console.test.mjs`（补充全面边界单测）
  - `dsh-mneme` Fork：`src/service.js` + 对应回归单测
  - `templates/profile/cordis.patch.yml.tmpl`（同步 `injectRotationTurns: 4`）
  - 运行态 `memory.db` 的 `user_settings.feature_flags`
- **已拍板方案**：
  1. **修正执行时序**：`yunxi-qq-media/src/index.js` 中的 `transformAssembly` 必须在 **`await next()` 之后**处理 `memory` 段落，绝不抢跑改名破坏 `dsh-mneme` 内部钩子。
  2. **升级为行级增量注入（Delta Injection）**：
     - 本轮全部记忆行指纹均已存在于当前会话 `seenFingerprints` → **原样返回 `lastEmittedText`**（确保 DSH 宿主 diff 判定无变化、彻底跳过追加新 `<system-reminder>`）；
     - 仅部分行为未见过的新记忆 → **仅输出新增记忆行**（带轻量增量头部，不再复读已发过的 pinned 与老记忆），将新增指纹合入 `seenFingerprints`，并**把 `lastEmittedText` 更新为本次增量文本**（确保下一轮无新增时仍能命中无变化跳过）；
     - 满足 `reminderRefreshTurns`（默认 `25` 轮）、触发 `compaction/end`、或执行任意记忆写操作（补齐 `memory_save`、`memory_pin`、`memory_update`、`memory_delete`、`memory_forget`、`memory_archive`）→ 清空 `seenFingerprints` 执行一次完整全量刷新。
  3. **修复 `dsh-mneme` 前置截断 Bug**：在 `src/service.js` 中将 `isVisibleInScope` / `strictScope` 过滤前置到 `poolSize` 截断之前，防止异区条目挤占本区轮换候选池。
  4. **运行态参数调整**：关闭 `profileFactsEnabled`（设为 `false`），并将 `injectRotationTurns` 设为 **`4`**（既有长尾记忆适度浮现，又不 1 轮乒乓）。
- **重点防 Bug 边界（单测必测）**：
  - 全命中返回 `lastEmittedText` 时绝不产出空块或损坏标签；
  - 仅有头尾封装行、无实际条目行时的退化处理；
  - 连续多轮「全量 → 增量 → 全命中跳过 → 写工具触发全刷 → 25 轮周期全刷 → compaction 全刷」状态机转移；
  - 多会话并发隔离（私聊与群聊 `seenFingerprints` 互不串台）；
  - `await next()` 后执行时，上游插件对 `entry.name === 'memory'` 的修改完整可见。

---

### P3：堵死私聊 ↔ 群聊记忆串台（保持单套全局配置架构）

- **已拍板边界**：**不在 `dsh-mneme` 拆两套私聊/群聊差异化参数配置**，只彻底堵死已查明的 3 处跨区串台漏洞。
- **涉及文件与数据**：
  - `dsh-mneme` Fork：`src/dream.js`（及 `src/service.js` 必要校验）+ 回归单测
  - 运行态 `<RUNTIME_ROOT>/memory/mneme/memory.db`（**操作前必先跑 `scripts/backup-state.ps1`**）
- **已拍板方案**：
  1. 关闭跨群泄露的 `profileFactsEnabled`（与 P2 联动）。
  2. **隔离 `autoDream` 全局总览**：当开启 `strictScope` 且存在 `scopeHardWallWorkspaces` 时，`dream.js` 改为按 `workspace_scope` 分桶独立生成各自区域的摘要总览（且严禁把多工作区记忆混写为 `workspace_scope = NULL` 向全区广播）。
  3. **运行态 `memory.db` 通用清理规则（先备份再执行）**：
     - 查找并归档旧版跨区 `workspace_scope IS NULL` 的全局总览条目（`type = 'summary'`）；
     - 核查处于工作区根目录（非硬墙子目录）下的 `workspace_scope_source = 'auto'` 历史残留活跃记忆，按其归属内容迁移至对应硬墙会话作用域或安全归档（消除全局 pinned 穿透所有聊天的复读问题）。
- **验收标准**：私聊召回与群聊召回 100% 互不包含对方会话记忆、总览或偏好；`dsh-mneme` 单测全绿。

---

### P4：最小改动缓解 AI 记忆工具惰性 + 修复自锁记录

- **已拍板边界**：**本次不修改 `dsh-mneme/src/guide.js`**，先依托人设已切换为 `mode: "append"` + 补全 `persona.prefix` 观察实效。
- **涉及文件与数据**：
  - `templates/profile/cordis.patch.yml.tmpl`（`preset-qq-chat` 的 `persona.prefix` 第 8 条）
  - 运行态 `<RUNTIME_ROOT>/memory/mneme/memory.db`（与 P3 同次备份后处理）
- **已拍板方案**：
  1. 在 `persona.prefix` 第 8 条补全 **`memory_save` 与 `memory_pin`** 强触发规则：明确「当对方要求记住、纠正习惯、约定待办或忘掉旧事时，**必须在当轮立刻调用对应记忆工具**，禁止只口头敷衍“记住了”；日常闲聊则交由后台自动总结；调用记忆工具时**严禁手动填写 `workspace_scope` / `agent_scope`**（由硬墙自动标注）」。
  2. **运行态自锁记录修复（通用规则）**：查询 `memory.db` 中因模型误填复合前缀（如 `workspace_scope` 包含预设名前缀与路径拼接 ` / `）导致在 `strictScope` 下对原会话不可见的活跃记录，将其 `workspace_scope` 规范化为实际硬墙目录路径并标记 `workspace_scope_source = 'explicit'`。
- **验收标准**：部署并 `/reset` 后，模型在系统提示词中完整可见第 8 条规则；原自锁规则记录在对应私聊召回中恢复可见。

---

### P5：保留纯 `|||` 词法状态机分条，优化提示词表达

- **已拍板边界**：**不动现有 `chunk.js` / `outbound.js` 的纯 `|||` 词法状态机分条代码**（不引入句号分条，也不急于切换 `\n\n` 分条），先基于人设 `mode: "append"` 生效后观察真实表现。
- **涉及文件**：
  - `templates/profile/cordis.patch.yml.tmpl`（`preset-qq-chat` 的 `persona.prefix`）
- **已拍板方案**：
  - 将 `|||` 拟人分条规则精炼提炼得更醒目（紧贴日常聊天节奏原则），补充 1 个极短自然示例（如 `好呀 ||| 你先忙，弄完叫我`），同时保留原有克制边界（不每句必拆、最多 3 条、技术解答/列表/代码块/群聊禁用）。
- **验收标准**：`deploy.ps1 -DryRun` 通过；部署并 `/reset` 后在实机私聊中确认模型能够自然、克制地按需使用 `|||`。

---

## 三、建议施工分工（供下次启动参考）

- **开工前**：先执行 `scripts/backup-state.ps1 -Label pre-v1.2.0`。
- **2 名零文件重叠主实现 + 1 名独立 verifier**：
  1. `media-template-dev`：负责 `yunxi-qqbot` 主仓（P1 + P2 防抖增量/时序 + P4/P5 模板提示词 + `capture.ps1` + 私有仓 `qq-media.overrides.json.tmpl` + 清空旧日期缓存目录）。
  2. `mneme-dev`：负责 `dsh-mneme` Fork（P2 `strictScope` 前置过滤 + P3 `dream.js` 分区隔离 + 单测打 `.tgz` + 更新私有仓 `tarballPath`）与运行态 `memory.db` 精准整理（P2/P3/P4）。
  3. `verifier`：重点对抗审查 **P2 行级增量防抖状态机与 `await next()` 时序**、**P3 跨区隔离零泄露**、全量双仓单测与 `doctor.ps1`。
- **完工后**：严格按 [`docs/UPDATE-CHECKLIST.md`](./UPDATE-CHECKLIST.md) 核销本页、更新 `CHANGELOG.md` 并提交推送。
