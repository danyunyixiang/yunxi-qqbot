function OverviewHealthTab(props) {
  const readonlyInfo = props.readonlyInfo || {};
  const overridesData = props.overridesData || null;
  const health = props.health || null;
  const ttsBackend = props.ttsBackend || 'fish';

  return h('div', { className: 'yqm-list', 'data-tab-panel': 'overview' },
    h('div', { className: 'yqm-card', 'data-section': 'overview' },
      h('div', { className: 'yqm-card-head' },
        h('div', { className: 'yqm-title' },
          h('span', null, '运行态与冷配置摘要'),
          readonlyInfo.yunxiQqConnected
            ? h('span', { className: 'yqm-badge yqm-badge-ok' }, 'QQ 通道已联动')
            : h('span', { className: 'yqm-badge' }, 'QQ 通道未连接 / 独立模式')),
        overridesData && overridesData.overridesPath
          ? h('span', { className: 'yqm-hint yqm-mono' }, String(overridesData.overridesPath))
          : null),
      h('div', { className: 'yqm-grid3' },
        h('div', { className: 'yqm-kv' },
          h('span', { className: 'yqm-kv-k' }, 'ComfyUI 地址（冷配置）'),
          h('span', { className: 'yqm-kv-v yqm-mono' }, readonlyInfo.comfyBaseUrl || '—')),
        h('div', { className: 'yqm-kv' },
          h('span', { className: 'yqm-kv-k' }, 'Local TTS 地址（冷配置）'),
          h('span', { className: 'yqm-kv-v yqm-mono' }, readonlyInfo.localTtsBaseUrl || '—')),
        h('div', { className: 'yqm-kv' },
          h('span', { className: 'yqm-kv-k' }, 'Local TTS 模型'),
          h('span', { className: 'yqm-kv-v yqm-mono' }, readonlyInfo.localTtsModel || '—'))),
      h('div', { className: 'yqm-grid3' },
        h('div', { className: 'yqm-kv' },
          h('span', { className: 'yqm-kv-k' }, '当前语音后端'),
          h('span', { className: 'yqm-kv-v' }, ttsBackend === 'local' ? '本机 Qwen3-TTS (local)' : 'Fish Audio 云端 API (fish)')),
        h('div', { className: 'yqm-kv' },
          h('span', { className: 'yqm-kv-k' }, '缓存目录 (TTS / 生图)'),
          h('span', { className: 'yqm-kv-v yqm-mono' }, (readonlyInfo.ttsOutputDir || '—') + ' · ' + (readonlyInfo.generatedImageDir || '—'))),
        h('div', { className: 'yqm-kv' },
          h('span', { className: 'yqm-kv-k' }, '表情包工作区'),
          h('span', { className: 'yqm-kv-v yqm-mono' }, readonlyInfo.stickerWorkspaceDir || '—')))),

    h('div', { className: 'yqm-card', 'data-section': 'health-check' },
      h('div', { className: 'yqm-card-head' },
        h('div', { className: 'yqm-title' },
          h('span', null, '依赖连通性体检（ComfyUI & PixAI Tagger）'),
          health
            ? h('span', {
                className: 'yqm-badge ' + (health.comfyui && health.comfyui.ok && health.tagger && health.tagger.ok ? 'yqm-badge-ok' : 'yqm-badge-warn'),
              }, health.comfyui && health.comfyui.ok && health.tagger && health.tagger.ok ? '全部就绪' : '存在未就绪项')
            : h('span', { className: 'yqm-badge' }, '尚未检测')),
        health && health.checkedAt
          ? h('span', { className: 'yqm-hint' }, '检测时间：' + formatTime(health.checkedAt))
          : null),
      !health
        ? h('p', { className: 'yqm-hint' }, '点击顶部状态栏的“立即检测”按需探测 ComfyUI HTTP 连通性、PixAI Tagger Python 环境与脚本状态，以及 TTS / QQ 通道状态。')
        : h('div', { className: 'yqm-grid2' },
            h('div', { className: 'yqm-item' },
              h('div', { className: 'yqm-card-head' },
                h('strong', null, 'ComfyUI 服务'),
                h('span', {
                  className: 'yqm-badge ' + (health.comfyui && health.comfyui.ok ? 'yqm-badge-ok' : 'yqm-badge-err'),
                }, health.comfyui && health.comfyui.ok ? '在线就绪' : '不可达')),
              h('span', { className: 'yqm-hint yqm-mono' }, (health.comfyui && health.comfyui.url) || '—'),
              health.comfyui && health.comfyui.ok
                ? h('span', { className: 'yqm-hint' },
                    'HTTP ' + String(health.comfyui.status || 200) + ' · 延迟 ' + String(health.comfyui.latencyMs || 0) + ' ms')
                : h('span', { className: 'yqm-hint' }, '错误：' + String((health.comfyui && health.comfyui.error) || '连接失败'))),
            h('div', { className: 'yqm-item' },
              h('div', { className: 'yqm-card-head' },
                h('strong', null, 'PixAI Tagger & Anima 校验'),
                h('span', {
                  className: 'yqm-badge ' + (health.tagger && health.tagger.ok ? 'yqm-badge-ok' : 'yqm-badge-err'),
                }, health.tagger && health.tagger.ok ? '环境就绪' : '缺失项')),
              h('span', { className: 'yqm-hint' },
                'Python: ' + (health.tagger && health.tagger.pythonExists ? (health.tagger.pythonVersion || '已找到') : '未找到')),
              h('span', { className: 'yqm-hint' },
                '打标脚本: ' + (health.tagger && health.tagger.taggerScriptExists ? '存在' : '缺失')
                  + ' · 校验脚本: ' + (health.tagger && health.tagger.validatorScriptExists ? '存在' : '缺失')),
              health.tagger && health.tagger.error
                ? h('span', { className: 'yqm-hint' }, '详情：' + String(health.tagger.error))
                : null),
            h('div', { className: 'yqm-item' },
              h('div', { className: 'yqm-card-head' },
                h('strong', null, 'TTS 引擎'),
                h('span', {
                  className: 'yqm-badge ' + (health.tts && health.tts.ok ? 'yqm-badge-ok' : 'yqm-badge-warn'),
                }, health.tts && health.tts.ok ? '已就绪' : '待配置')),
              h('span', { className: 'yqm-hint' },
                '后端：' + String((health.tts && health.tts.backend) || '—')
                  + ' · 凭据/端点：' + (health.tts && health.tts.configured ? '已配置' : '未配置')),
              health.tts && health.tts.detail
                ? h('span', { className: 'yqm-hint' }, String(health.tts.detail))
                : null),
            h('div', { className: 'yqm-item' },
              h('div', { className: 'yqm-card-head' },
                h('strong', null, 'QQ 通道服务 (yunxiQq)'),
                h('span', {
                  className: 'yqm-badge ' + (health.yunxiQq && health.yunxiQq.connected ? 'yqm-badge-ok' : 'yqm-badge'),
                }, health.yunxiQq && health.yunxiQq.connected
                  ? '已挂载且在线'
                  : (health.yunxiQq && health.yunxiQq.mounted ? '已挂载未连 WS' : '未挂载（独立模式）')))))));
}
