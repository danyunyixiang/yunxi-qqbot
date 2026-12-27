function StickersTab(props) {
  const stickersData = props.stickersData || null;
  const stickerQuery = props.stickerQuery || '';
  const stickerFilter = props.stickerFilter || 'all';
  const busyKey = props.busyKey || '';

  const allStickers = Array.isArray(stickersData && stickersData.stickers) ? stickersData.stickers : [];
  const missingCount = Number((stickersData && stickersData.missing) || 0);
  const healableCount = Number((stickersData && stickersData.healable) || 0);
  const hasIssues = missingCount > 0 || healableCount > 0;
  const abnormalStickers = allStickers.filter((st) => !st.exists || Boolean(st.needsHeal));
  const visibleStickers = stickerFilter === 'abnormal' ? abnormalStickers : allStickers;

  return h('div', { className: 'yqm-list', 'data-tab-panel': 'stickers' },
    h('div', { className: 'yqm-card', 'data-section': 'stickers' },
      h('div', { className: 'yqm-card-head' },
        h('div', { className: 'yqm-title' },
          h('span', null, '表情包库概览与跨盘自愈'),
          hasIssues
            ? h('span', { className: 'yqm-badge yqm-badge-warn' },
                '存在缺失/待修复（缺失 ' + missingCount + ' · 可自愈 ' + healableCount + '）')
            : h('span', { className: 'yqm-badge yqm-badge-ok' }, '路径完整')),
        h('button', {
          type: 'button',
          'data-action': 'stickers-heal',
          className: hasIssues ? 'yqm-btn yqm-btn-sm yqm-btn-primary' : 'yqm-btn yqm-btn-sm',
          disabled: busyKey === 'stickers-heal',
          onClick: props.onHealStickers,
        }, busyKey === 'stickers-heal' ? '自愈中...' : '一键自愈 (healHashStickers)')),

      h('div', { className: 'yqm-grid4' },
        h('div', { className: 'yqm-kv' },
          h('span', { className: 'yqm-kv-k' }, '收藏总数'),
          h('span', { className: 'yqm-kv-v' }, String((stickersData && stickersData.total) || 0))),
        h('div', { className: 'yqm-kv' },
          h('span', { className: 'yqm-kv-k' }, '文件存在'),
          h('span', { className: 'yqm-kv-v' }, String((stickersData && stickersData.existing) || 0))),
        h('div', { className: 'yqm-kv' },
          h('span', { className: 'yqm-kv-k' }, '缺失/损坏路径'),
          h('span', { className: 'yqm-kv-v' }, String(missingCount))),
        h('div', { className: 'yqm-kv' },
          h('span', { className: 'yqm-kv-k' }, '可自愈项'),
          h('span', { className: 'yqm-kv-v' }, String(healableCount)))),

      stickersData && stickersData.facesDir
        ? h('p', { className: 'yqm-hint yqm-mono' }, '表情包目录：' + stickersData.facesDir)
        : null,

      h('form', { className: 'yqm-row', onSubmit: props.onSearchStickers },
        h('input', {
          className: 'yqm-input yqm-grow',
          type: 'text',
          placeholder: '按名称或标签筛选已收藏表情包...',
          value: stickerQuery,
          onChange: (e) => props.onStickerQueryChange(e.target.value),
        }),
        h('button', {
          type: 'submit',
          className: 'yqm-btn yqm-btn-sm',
          disabled: busyKey === 'stickers-search',
        }, busyKey === 'stickers-search' ? '筛选中...' : '筛选')),

      h('div', { className: 'yqm-tabs', 'data-section': 'sticker-filter-pills' },
        h('button', {
          type: 'button',
          'data-sticker-filter': 'all',
          className: 'yqm-tab' + (stickerFilter === 'all' ? ' yqm-tab-active' : ''),
          onClick: () => props.onStickerFilterChange('all'),
        }, '全部 (' + allStickers.length + ')'),
        h('button', {
          type: 'button',
          'data-sticker-filter': 'abnormal',
          className: 'yqm-tab' + (stickerFilter === 'abnormal' ? ' yqm-tab-active' : ''),
          onClick: () => props.onStickerFilterChange('abnormal'),
        }, '仅看异常 (' + abnormalStickers.length + ')')),

      visibleStickers.length === 0
        ? h('p', { className: 'yqm-hint' },
            stickerFilter === 'abnormal'
              ? '当前无路径缺失或待自愈的异常表情包。'
              : '当前没有匹配的表情包条目。')
        : h('div', { className: 'yqm-sticker-scroll' },
            visibleStickers.map((st, idx) => h('div', { key: (st.filename || st.name || '') + '-' + idx, className: 'yqm-item', 'data-sticker-item': st.name || st.filename || String(idx) },
              h('div', { className: 'yqm-card-head' },
                h('div', { className: 'yqm-row' },
                  h('strong', null, st.name || st.filename || '未命名'),
                  st.exists
                    ? h('span', { className: 'yqm-badge yqm-badge-ok' }, '可用')
                    : h('span', { className: 'yqm-badge yqm-badge-err' }, '路径缺失'),
                  st.needsHeal
                    ? h('span', { className: 'yqm-badge yqm-badge-warn' }, '待自愈')
                    : null),
                st.at ? h('span', { className: 'yqm-hint' }, formatTime(st.at)) : null),
              st.summary ? h('div', { className: 'yqm-hint' }, String(st.summary)) : null,
              Array.isArray(st.tags) && st.tags.length > 0
                ? h('div', { className: 'yqm-row' },
                    st.tags.map((tg, tIdx) => h('span', { key: String(tIdx), className: 'yqm-tag' }, String(tg))))
                : null,
              h('span', { className: 'yqm-hint yqm-mono' }, String(st.filename || st.path || '')))))));
}
