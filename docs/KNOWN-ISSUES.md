# Known Issues / 已知问题记录

## 1. 私聊合并转发缺失机器人自身历史消息（NapCat 4.18.42 上游限制）

- **状态**：已确认上游根因，按当前版本决策暂不修改 NapCat 本体，持续跟踪上游更新。
- **影响范围**：私聊（C2C）场景下，用户将「用户 + 机器人」双方历史对话打包为合并转发发给机器人时，展开结果中仅包含对方发言，机器人自己发出的子消息全部缺失。

### 实证结论
1. **插件侧零过滤**：
   - `plugins/yunxi-qq-core/src/inbound.js` 中的 `selfId` 过滤仅作用于顶层入站事件（避免机器人回复自己）；
   - `plugins/yunxi-qq-core/src/forward.js` 与 `onebot/segment.js` 不存在任何按 `selfId` / `post_type` / `message_sent_type` 过滤合并转发子消息的逻辑。
2. **跨版本复现**：
   - 2026-12-09 旧版 `dsh-qq-onebot`（同样无子消息 `selfId` 过滤）与 2026-12-16 现役 `yunxi-qq-core` 均 100% 复现私聊合并转发缺失机器人自身消息的现象（如 22 条双方对话仅返回 11 条用户消息）。
3. **上游 NapCat 4.18.42 根因定位**：
   - 已排除 `reportSelfMessage: false`：该配置仅作用于实时事件推送分支，不影响 `get_forward_msg` RPC 返回。
   - 根因位于 NapCat 4.18.42 的 `GoCQHTTP_GetForwardMsg._handle` → `getMsgHistory` → `multiForwardMsgElement` → NTQQ `NodeIKernelMsgService/getMultiMsg` → `parseMultiMessageContent` → `parseMessageV2` 链路：
     - `parseMultiMessageContent` 会对每条子消息执行 `parseMessageV2` 并调用 `.filter((o) => o !== void 0)`；
     - 在私聊（C2C）合并转发中，NTQQ `getMultiMsg` 返回的机器人自发子消息因节点字段异常（如 `senderUin`/`senderUid`、`peerUin`/`peerUid` 为空或 `"0"`，或 `chatType` 不在预期集合内），触发 `parseMessageV2` 提前返回 `undefined` 而被静默丢弃。

### 插件侧已做准备
- `forward.js` 已对 `user_id === selfId` 的子消息明确标注身份为 `我自己(昵称)`（无昵称则 `我自己`）；
- `forward.js` 在 `get_forward_msg(id)` 失败或返回空列表且存在不同 `res_id` 时会自动做一次 `res_id` 回退尝试；
- 一旦上游 NapCat / NTQQ 返回机器人自身子消息，插件侧可立即无痛识别与展示。

### 后续排查与升级方向
1. 升级 NapCat 至最新版本（高于 `4.18.42`）并复测私聊合并转发 `get_forward_msg` 返回体；
2. 必要时开启一次 `debug` 抓包，对比数字 `msgId` 路径（`getMsgHistory` → `getMultiMsg`）与 `res_id` 路径（`FetchForwardMsg`）的原始返回差异，确认缺失发生在 NTQQ `getMultiMsg` 还是 `parseMessageV2`；
3. 若确认为 NTQQ 内核长期限制，可考虑在插件侧针对私聊单边合并转发补充轻提示，引导 AI 结合本地 `聊天记录` 核对自身发言。

---

## 2. `dsh-mneme` 历史 `sleep` 模式提炼条目为 `workspace_scope IS NULL`（待观察）

- **状态**：已记录观察，暂不越权修改，视后续实机使用表现决定是否收紧。
- **现象与影响**：`v1.2.0` 已在 `dsh-mneme` `dream.js` 中对硬墙工作区实施分桶隔离，使私聊与群聊活跃记忆互不混写、各自生成专属 `explicit` 总览；但 `sleep` 模式历史提炼出的全局 `type = 'pattern'` 条目仍带有 `workspace_scope IS NULL`，在 `autoDream` 运行时会落入独立的 `__global__` 桶（不会混入任何私聊或群聊硬墙条目，但可能单独生成一条仅涵盖全局 `pattern` 的摘要）。
- **后续方向**：若后续不希望全局 `pattern` 或其摘要占用私聊/群聊注入名额，可按需为 `sleep` 模式提炼补齐硬墙分桶归属，或将历史全局 `pattern` 按归属迁移/归档。
