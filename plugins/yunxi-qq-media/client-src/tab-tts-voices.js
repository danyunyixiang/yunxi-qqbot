function TtsVoicesTab(props) {
  const getVal = props.getVal;
  const setVal = props.setVal;
  const currentVoices = props.currentVoices || [];
  const defaultVoiceId = props.defaultVoiceId || '';
  const credential = props.credential || null;
  const targetCredEnv = props.targetCredEnv || 'FISH_AUDIO_API_KEY';
  const secretInput = props.secretInput || '';
  const busyKey = props.busyKey || '';
  const backend = String(getVal('ttsBackend', 'fish'));
  const isLocal = backend === 'local';

  return h('div', { className: 'yqm-list', 'data-tab-panel': 'tts' },
    h('div', { className: 'yqm-card', 'data-section': 'tts-config' },
      h('div', { className: 'yqm-card-head' },
        h('div', { className: 'yqm-title' },
          h('span', null, 'TTS 后端与语音参数'),
          h('span', { className: 'yqm-badge yqm-badge-accent' }, isLocal ? '本机 Qwen3-TTS' : 'Fish Audio S3')),
        h('span', { className: 'yqm-hint' }, '按后端自动展开对应参数')),

      h('label', { className: 'yqm-field' },
        h('span', { className: 'yqm-label' }, 'TTS 后端引擎 (ttsBackend)'),
        h('select', {
          className: 'yqm-select',
          'data-field': 'ttsBackend',
          value: backend,
          onChange: (e) => setVal('ttsBackend', e.target.value),
        },
          h('option', { value: 'fish' }, 'Fish Audio 云端 API (fish)'),
          h('option', { value: 'local' }, '本机 Qwen3-TTS (local)'))),

      !isLocal
        ? h('div', { className: 'yqm-list', 'data-tts-section': 'fish' },
            h('div', { className: 'yqm-grid2' },
              h('label', { className: 'yqm-field' },
                h('span', { className: 'yqm-label' }, 'Fish 模型 (fishModel)'),
                h('input', {
                  className: 'yqm-input yqm-mono',
                  type: 'text',
                  value: String(getVal('fishModel', 's3-pro-free')),
                  onChange: (e) => setVal('fishModel', e.target.value),
                })),
              h('label', { className: 'yqm-field' },
                h('span', { className: 'yqm-label' }, '默认音色 ID (fishDefaultVoiceId)'),
                h('input', {
                  className: 'yqm-input yqm-mono',
                  'data-field': 'fishDefaultVoiceId',
                  type: 'text',
                  placeholder: '留空或点击下方音色卡片“设为默认”',
                  value: defaultVoiceId,
                  onChange: (e) => setVal('fishDefaultVoiceId', e.target.value),
                }))),
            h('div', { className: 'yqm-grid3' },
              h('label', { className: 'yqm-field' },
                h('span', { className: 'yqm-label' }, '凭据环境变量名 (fishApiKeyEnv)'),
                h('input', {
                  className: 'yqm-input yqm-mono',
                  type: 'text',
                  placeholder: 'FISH_AUDIO_API_KEY（需以 FISH_ 开头）',
                  value: String(getVal('fishApiKeyEnv', 'FISH_AUDIO_API_KEY')),
                  onChange: (e) => setVal('fishApiKeyEnv', e.target.value),
                })),
              h('label', { className: 'yqm-field' },
                h('span', { className: 'yqm-label' }, '输出音频格式 (fishFormat)'),
                h('select', {
                  className: 'yqm-select',
                  value: String(getVal('fishFormat', 'wav')),
                  onChange: (e) => setVal('fishFormat', e.target.value),
                },
                  h('option', { value: 'wav' }, 'wav（支持纯 JS 响度均衡）'),
                  h('option', { value: 'mp3' }, 'mp3（透传 volumeDb）'),
                  h('option', { value: 'opus' }, 'opus（透传 volumeDb）'))),
              h('label', { className: 'yqm-field' },
                h('span', { className: 'yqm-label' }, '目标响度 (targetLoudnessDb)'),
                h('input', {
                  className: 'yqm-input',
                  type: 'number',
                  min: '-28',
                  max: '-10',
                  step: '0.5',
                  value: String(getVal('targetLoudnessDb', -17)),
                  onChange: (e) => setVal('targetLoudnessDb', e.target.value),
                }))),
            h('div', { className: 'yqm-toggle-row' },
              h('div', { className: 'yqm-grow' },
                h('div', { className: 'yqm-label' }, '启用自动响度归一化 (autoNormalizeVolume)'),
                h('div', { className: 'yqm-hint' }, 'WAV 模式下用纯 Node.js 自动拉齐多音色响度防止爆音')),
              h(SwitchControl, {
                checked: Boolean(getVal('autoNormalizeVolume', true)),
                onChange: (next) => setVal('autoNormalizeVolume', next),
              })),
            h('div', { className: 'yqm-grid3' },
              h('label', { className: 'yqm-field' },
                h('span', { className: 'yqm-label' }, 'Fish 代理地址 (fishProxyUrl)'),
                h('input', {
                  className: 'yqm-input yqm-mono',
                  type: 'text',
                  placeholder: 'http://127.0.0.1:7890（留空直连）',
                  value: String(getVal('fishProxyUrl', '')),
                  onChange: (e) => setVal('fishProxyUrl', e.target.value),
                })),
              h('label', { className: 'yqm-field' },
                h('span', { className: 'yqm-label' }, 'Fish 超时 (fishTimeoutMs)'),
                h('input', {
                  className: 'yqm-input',
                  type: 'number',
                  min: '5000',
                  max: '180000',
                  value: String(getVal('fishTimeoutMs', 45000)),
                  onChange: (e) => setVal('fishTimeoutMs', e.target.value),
                })),
              h('label', { className: 'yqm-field' },
                h('span', { className: 'yqm-label' }, '429 最大重试次数 (fishMaxRetries)'),
                h('input', {
                  className: 'yqm-input',
                  type: 'number',
                  min: '0',
                  max: '5',
                  value: String(getVal('fishMaxRetries', 2)),
                  onChange: (e) => setVal('fishMaxRetries', e.target.value),
                }))))
        : h('div', { className: 'yqm-grid2', 'data-tts-section': 'local' },
            h('label', { className: 'yqm-field' },
              h('span', { className: 'yqm-label' }, 'Local TTS 默认声线指令 (localTtsDefaultInstructions)'),
              h('textarea', {
                className: 'yqm-textarea',
                'data-field': 'localTtsDefaultInstructions',
                placeholder: '描述本机 Qwen3-TTS 的默认语气与音色特征',
                value: String(getVal('localTtsDefaultInstructions', '')),
                onChange: (e) => setVal('localTtsDefaultInstructions', e.target.value),
              })),
            h('label', { className: 'yqm-field' },
              h('span', { className: 'yqm-label' }, 'Local TTS 超时 (localTtsTimeoutMs)'),
              h('input', {
                className: 'yqm-input',
                'data-field': 'localTtsTimeoutMs',
                type: 'number',
                min: '10000',
                max: '600000',
                value: String(getVal('localTtsTimeoutMs', 300000)),
                onChange: (e) => setVal('localTtsTimeoutMs', e.target.value),
              })))),

    !isLocal
      ? h('div', { className: 'yqm-card', 'data-section': 'fish-voices' },
          h('div', { className: 'yqm-card-head' },
            h('div', { className: 'yqm-title' },
              h('span', null, '动态多音色预设表'),
              h('span', { className: 'yqm-badge' }, String(currentVoices.length) + ' 个音色')),
            h('button', {
              type: 'button',
              className: 'yqm-btn yqm-btn-sm',
              onClick: props.onAddVoice,
            }, '+ 新增音色')),
          h('p', { className: 'yqm-hint' }, '保存后后端将自动触发 reregisterTools()，AI 无需重启即可看到最新音色列表。'),
          currentVoices.length === 0
            ? h('p', { className: 'yqm-hint' }, '尚未配置预设音色，点击“+ 新增音色”添加。')
            : h('div', { className: 'yqm-list' },
                currentVoices.map((v, idx) => {
                  const isDefault = Boolean(v.referenceId && defaultVoiceId && v.referenceId === defaultVoiceId);
                  return h('div', {
                    key: String(idx),
                    className: 'yqm-voice-card' + (isDefault ? ' yqm-voice-card-default' : ''),
                  },
                    h('div', { className: 'yqm-card-head' },
                      h('div', { className: 'yqm-row' },
                        h('strong', null, v.name || ('未命名音色 #' + (idx + 1))),
                        isDefault ? h('span', { className: 'yqm-badge yqm-badge-accent' }, '当前默认') : null),
                      h('div', { className: 'yqm-row' },
                        h('button', {
                          type: 'button',
                          className: 'yqm-btn yqm-btn-sm',
                          disabled: !v.referenceId || isDefault,
                          onClick: () => setVal('fishDefaultVoiceId', v.referenceId),
                        }, isDefault ? '已是默认' : '设为默认'),
                        h('button', {
                          type: 'button',
                          className: 'yqm-btn yqm-btn-sm yqm-btn-danger',
                          onClick: () => props.onRemoveVoice(idx),
                        }, '删除'))),
                    h('div', { className: 'yqm-grid3' },
                      h('label', { className: 'yqm-field' },
                        h('span', { className: 'yqm-label' }, '音色名称 (name)'),
                        h('input', {
                          className: 'yqm-input',
                          type: 'text',
                          placeholder: '例如：主声线',
                          value: v.name,
                          onChange: (e) => props.onUpdateVoice(idx, 'name', e.target.value),
                        })),
                      h('label', { className: 'yqm-field' },
                        h('span', { className: 'yqm-label' }, 'Fish referenceId'),
                        h('input', {
                          className: 'yqm-input yqm-mono',
                          type: 'text',
                          placeholder: '<VOICE_REFERENCE_ID>',
                          value: v.referenceId,
                          onChange: (e) => props.onUpdateVoice(idx, 'referenceId', e.target.value),
                        })),
                      h('label', { className: 'yqm-field' },
                        h('span', { className: 'yqm-label' }, '音量微调 (volumeDb)'),
                        h('input', {
                          className: 'yqm-input',
                          type: 'number',
                          min: '-12',
                          max: '12',
                          step: '0.5',
                          value: String(v.volumeDb == null ? 0 : v.volumeDb),
                          onChange: (e) => props.onUpdateVoice(idx, 'volumeDb', e.target.value),
                        }))),
                    h('label', { className: 'yqm-field' },
                      h('span', { className: 'yqm-label' }, '风格与适用场景描述 (style)'),
                      h('input', {
                        className: 'yqm-input',
                        type: 'text',
                        placeholder: '向 AI 说明此声线的语气特点与适用场景',
                        value: v.style,
                        onChange: (e) => props.onUpdateVoice(idx, 'style', e.target.value),
                      })));
                })))
      : null,

    h('div', { className: 'yqm-card', 'data-section': 'credential' },
      h('div', { className: 'yqm-card-head' },
        h('div', { className: 'yqm-title' },
          h('span', null, '安全凭据托管（DSH credentials）'),
          credential && credential.configured
            ? h('span', { className: 'yqm-badge yqm-badge-ok' }, '已配置')
            : h('span', { className: 'yqm-badge yqm-badge-warn' }, '未配置')),
        h('button', {
          type: 'button',
          className: 'yqm-btn yqm-btn-sm',
          onClick: props.onRefreshCredential,
        }, '刷新凭据状态')),
      h('p', { className: 'yqm-hint' },
        '密钥仅通过 /api/yunxi-qq-media/credential 写入 ~/.dsh/.credentials.yaml，后端绝不回传明文，也绝不写入 overrides.json。'),
      h('div', { className: 'yqm-grid3' },
        h('div', { className: 'yqm-kv' },
          h('span', { className: 'yqm-kv-k' }, '凭据变量名 (envName)'),
          h('span', { className: 'yqm-kv-v yqm-mono' }, targetCredEnv)),
        h('div', { className: 'yqm-kv' },
          h('span', { className: 'yqm-kv-k' }, '凭据来源 (source)'),
          h('span', { className: 'yqm-kv-v' }, (credential && credential.source) || '未设置')),
        h('div', { className: 'yqm-kv' },
          h('span', { className: 'yqm-kv-k' }, '掩码预览 (masked)'),
          h('span', { className: 'yqm-kv-v yqm-mono' }, (credential && credential.masked) || '—'))),
      h('div', { className: 'yqm-row' },
        h('input', {
          className: 'yqm-input yqm-grow',
          type: 'password',
          autoComplete: 'new-password',
          disabled: credential && credential.writable === false,
          placeholder: credential && credential.configured
            ? '输入新 Fish Audio API Key 以覆盖更新'
            : '输入 Fish Audio API Key 写入 ~/.dsh/.credentials.yaml',
          value: secretInput,
          onChange: (e) => props.onSecretInputChange(e.target.value),
        }),
        h('button', {
          type: 'button',
          className: 'yqm-btn yqm-btn-primary',
          disabled: busyKey === 'cred-set' || (credential && credential.writable === false) || !secretInput.trim(),
          onClick: props.onSaveCredential,
        }, busyKey === 'cred-set' ? '写入中...' : '安全写入凭据'),
        h('button', {
          type: 'button',
          className: 'yqm-btn yqm-btn-danger',
          disabled: busyKey === 'cred-unset' || (credential && credential.writable === false),
          onClick: props.onClearCredential,
        }, busyKey === 'cred-unset' ? '清除中...' : '清除凭据'))));
}
