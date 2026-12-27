function ChatRulesTab(props) {
  const { fields, overridesFile } = props;
  const { renderText, renderList, renderToggle, renderModeSelect } = fields;

  return h('div', { className: 'yqc-list', 'data-tab-panel': 'chat' },
    h('div', { className: 'yqc-card', 'data-section': 'permissions' },
      h('div', { className: 'yqc-card-head' },
        h('div', { className: 'yqc-title' }, h('span', null, '白名单与权限')),
        overridesFile ? h('span', { className: 'yqc-hint yqc-mono' }, overridesFile) : null),
      h('p', { className: 'yqc-hint' },
        '仅暴露热调参白名单字段，严禁写入 Token、WS 地址、本机路径或预设等冷架构参数。'),
      h('div', { className: 'yqc-grid2' },
        renderModeSelect('privateMode', '私聊接入模式'),
        renderList('privateAllow', '私聊白名单 (privateAllow)', { hint: '改动后需 capture + deploy 同步记忆硬墙' })),
      h('div', { className: 'yqc-grid2' },
        renderModeSelect('groupMode', '群聊接入模式'),
        renderList('groupAllow', '群聊白名单 (groupAllow)', { hint: '改动后需 capture + deploy 同步记忆硬墙' })),
      h('div', { className: 'yqc-grid2' },
        renderList('ownerIds', '主人 QQ 列表 (ownerIds)', { hint: '群内斜杠命令与定时管理仅限主人' }),
        renderText('ownerLabel', '群内主人称呼', { placeholder: '主人' })),
      renderToggle('requireMention', '群聊需 @ 或引用才触发 (requireMention)', '关闭则监听白名单群所有消息', true),
      renderToggle('replyToPrivate', '启用私聊自动回复 (replyToPrivate)', '关闭后将不再回复任何私聊消息', true)),

    h('div', { className: 'yqc-card', 'data-section': 'merge-buffer' },
      h('div', { className: 'yqc-title' }, h('span', null, '连发合并与群聊背景缓冲')),
      h('div', { className: 'yqc-grid3' },
        renderText('mergeWindowMs', '连发合并窗口 (ms)', { type: 'number', min: '0', fallback: 5000 }),
        renderText('groupContextMaxMessages', '群背景缓存最大条数', { type: 'number', min: '0', fallback: 15 }),
        renderText('groupContextMaxAgeMinutes', '群背景最长保留 (分钟)', { type: 'number', min: '1', fallback: 30 }))),

    h('div', { className: 'yqc-card', 'data-section': 'bubble-split' },
      h('div', { className: 'yqc-title' }, h('span', null, '拟人分条与气泡节奏')),
      renderToggle('bubbleSplitEnabled', '启用拟人分条发送 (bubbleSplitEnabled)', '仅按显式分隔符 ||| 拆分气泡；关闭时自动剥离非代码区 |||，绝不裸露给用户', true),
      renderToggle('bubbleSplitInGroup', '允许群聊拟人分条 (bubbleSplitInGroup)', '默认关闭以防群内刷屏；关闭时群聊自动剥离 ||| 并合为单条发送', false),
      h('div', { className: 'yqc-grid3' },
        renderText('bubbleMaxParts', '单次最大气泡数 (1~6)', { type: 'number', min: '1', max: '6', fallback: 3, hint: '超限部分合并进末条，绝不丢字' }),
        renderText('bubbleDelayMinMs', '气泡随机延迟下限 (ms)', { type: 'number', min: '0', max: '5000', fallback: 400 }),
        renderText('bubbleDelayMaxMs', '气泡随机延迟上限 (ms)', { type: 'number', min: '0', max: '8000', fallback: 1100 }))));
}
