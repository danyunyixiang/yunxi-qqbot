function MediaSettingsPanel() {
  const [loading, setLoading] = useState(true);
  const [activeTab, setActiveTab] = useState('overview');
  const [overridesData, setOverridesData] = useState(null);
  const [draft, setDraft] = useState({});
  const [voicesDraft, setVoicesDraft] = useState(null);
  const [credential, setCredential] = useState(null);
  const [secretInput, setSecretInput] = useState('');
  const [stickersData, setStickersData] = useState(null);
  const [stickerQuery, setStickerQuery] = useState('');
  const [stickerFilter, setStickerFilter] = useState('all');
  const [health, setHealth] = useState(null);
  const [busyKey, setBusyKey] = useState('');
  const [feedback, setFeedback] = useState(null);

  const loadStickers = useCallback(async (q) => {
    const query = String(q == null ? '' : q).trim();
    const suffix = query ? ('?q=' + encodeURIComponent(query)) : '';
    const res = await apiGet('/stickers' + suffix);
    setStickersData(res);
  }, []);

  const loadCredential = useCallback(async (envName) => {
    const suffix = envName ? ('?envName=' + encodeURIComponent(envName)) : '';
    const res = await apiGet('/credential' + suffix);
    setCredential(res);
  }, []);

  const loadAll = useCallback(async (quiet) => {
    if (!quiet) setBusyKey('refresh');
    try {
      const [ov, cred, st] = await Promise.all([
        apiGet('/overrides'),
        apiGet('/credential'),
        apiGet('/stickers'),
      ]);
      setOverridesData(ov);
      setCredential(cred);
      setStickersData(st);
      setLoading(false);
    } catch (err) {
      setLoading(false);
      setFeedback({ tone: 'err', text: '加载 QQ 富媒体控制台失败：' + String(err.message || err) });
    } finally {
      if (!quiet) setBusyKey('');
    }
  }, []);

  useEffect(() => {
    loadAll(true);
  }, [loadAll]);

  const effective = (overridesData && overridesData.effective) || {};
  const readonlyInfo = (overridesData && overridesData.readonlyInfo) || {};

  const getVal = (key, fallback) => {
    if (Object.prototype.hasOwnProperty.call(draft, key)) return draft[key];
    const v = effective[key];
    return v === undefined || v === null ? fallback : v;
  };

  const setVal = (key, val) => {
    if (!ALLOWED_KEY_SET.has(key)) return;
    setDraft((prev) => Object.assign({}, prev, { [key]: val }));
  };

  const currentVoices = voicesDraft !== null
    ? voicesDraft
    : normalizeVoices(effective.fishVoices);

  const updateVoice = (index, field, val) => {
    const next = currentVoices.map((item, idx) => (idx === index
      ? Object.assign({}, item, { [field]: val })
      : item));
    setVoicesDraft(next);
  };

  const addVoice = () => {
    setVoicesDraft(currentVoices.concat([{ name: '', referenceId: '', style: '', volumeDb: 0 }]));
  };

  const removeVoice = (index) => {
    setVoicesDraft(currentVoices.filter((_v, idx) => idx !== index));
  };

  const dirty = computeDirtyState(draft, effective, voicesDraft);
  const dirtyCount = dirty.dirtyCount;
  const hasUnsaved = dirtyCount > 0;

  const handleSaveOverrides = async () => {
    if (!hasUnsaved) {
      setFeedback({ tone: 'ok', text: '没有需要保存的改动。' });
      return;
    }
    const payload = {};
    for (let i = 0; i < dirty.scalarKeys.length; i += 1) {
      const k = dirty.scalarKeys[i];
      const raw = draft[k];
      if (BOOL_KEYS.has(k)) {
        payload[k] = Boolean(raw);
      } else if (NUM_KEYS.has(k)) {
        const n = Number(raw);
        if (!Number.isFinite(n)) {
          setFeedback({ tone: 'warn', text: '字段 ' + k + ' 需要有效数字。' });
          return;
        }
        payload[k] = n;
      } else {
        payload[k] = String(raw == null ? '' : raw).trim();
      }
    }

    if (dirty.voicesDirty && voicesDraft !== null) {
      payload.fishVoices = voicesDraft
        .map((v) => {
          const vol = Number(v.volumeDb);
          return {
            name: String(v.name || '').trim(),
            referenceId: String(v.referenceId || '').trim(),
            style: String(v.style || '').trim(),
            volumeDb: Number.isFinite(vol) ? vol : 0,
          };
        })
        .filter((v) => v.name && v.referenceId);
    }

    setBusyKey('save-overrides');
    setFeedback(null);
    try {
      const res = await apiPost('/overrides', payload);
      setOverridesData((prev) => Object.assign({}, prev || {}, {
        overrides: res.overrides || (prev && prev.overrides) || {},
        effective: res.effective || effective,
      }));
      setDraft({});
      setVoicesDraft(null);
      const count = Number(res.reregisterCount || 0);
      const refreshed = res.toolsReregistered
        ? ('已触发 reregisterTools() 刷新 AI 工具描述' + (count > 0 ? '（累计第 ' + count + ' 次）' : ''))
        : '设置已热更新';
      setFeedback({
        tone: 'ok',
        text: '富媒体热调参保存成功（更新 ' + (Array.isArray(res.savedKeys) ? res.savedKeys.length : Object.keys(payload).length) + ' 项），' + refreshed + '。',
      });
      if (Object.prototype.hasOwnProperty.call(payload, 'fishApiKeyEnv')) {
        loadCredential(payload.fishApiKeyEnv).catch(() => {});
      }
    } catch (err) {
      setFeedback({ tone: 'err', text: '保存富媒体设置失败：' + String(err.message || err) });
    } finally {
      setBusyKey('');
    }
  };

  const targetCredEnv = String(
    (credential && credential.envName)
      || getVal('fishApiKeyEnv', 'FISH_AUDIO_API_KEY')
      || 'FISH_AUDIO_API_KEY'
  ).trim();

  const handleSaveCredential = async () => {
    const val = String(secretInput || '').trim();
    if (!val) {
      setFeedback({ tone: 'warn', text: '请输入要写入 DSH 凭据库的 API Key（若需清空请点击“清除凭据”）。' });
      return;
    }
    const currentEnv = String(effective.fishApiKeyEnv || 'FISH_AUDIO_API_KEY').trim();
    if (targetCredEnv !== currentEnv && !ENV_NAME_RE.test(targetCredEnv)) {
      setFeedback({ tone: 'warn', text: '凭据名必须等于当前 fishApiKeyEnv 或匹配 FISH_* 格式。' });
      return;
    }
    setBusyKey('cred-set');
    setFeedback(null);
    try {
      const res = await apiPost('/credential', { envName: targetCredEnv, value: val });
      setSecretInput('');
      setCredential(res);
      setFeedback({
        tone: 'ok',
        text: '凭据 ' + res.envName + ' 已安全写入 ~/.dsh/.credentials.yaml（绝不写入 overrides）。',
      });
    } catch (err) {
      setFeedback({ tone: 'err', text: '写入凭据失败：' + String(err.message || err) });
    } finally {
      setBusyKey('');
    }
  };

  const handleClearCredential = async () => {
    setBusyKey('cred-unset');
    setFeedback(null);
    try {
      const res = await apiPost('/credential', { envName: targetCredEnv, clear: true });
      setSecretInput('');
      setCredential(res);
      setFeedback({ tone: 'ok', text: '已通过 credentials.unset 清除凭据 ' + res.envName + '。' });
    } catch (err) {
      setFeedback({ tone: 'err', text: '清除凭据失败：' + String(err.message || err) });
    } finally {
      setBusyKey('');
    }
  };

  const handleHealStickers = async () => {
    setBusyKey('stickers-heal');
    setFeedback(null);
    try {
      const res = await apiPost('/stickers/heal', {});
      setFeedback({
        tone: 'ok',
        text: '表情包库自愈完成：共修复 ' + (res.healed || 0) + ' 条（哈希重命名 ' + (res.hashHealed || 0) + ' 条，跨盘路径修复 ' + (res.pathRepaired || 0) + ' 条，剩余缺失 ' + (res.missing || 0) + ' 条）。',
      });
      await loadStickers(stickerQuery);
    } catch (err) {
      setFeedback({ tone: 'err', text: '表情包库自愈失败：' + String(err.message || err) });
    } finally {
      setBusyKey('');
    }
  };

  const handleSearchStickers = async (e) => {
    if (e && typeof e.preventDefault === 'function') e.preventDefault();
    setBusyKey('stickers-search');
    try {
      await loadStickers(stickerQuery);
    } catch (err) {
      setFeedback({ tone: 'err', text: '查询表情包失败：' + String(err.message || err) });
    } finally {
      setBusyKey('');
    }
  };

  const handleHealthCheck = async () => {
    setBusyKey('health');
    setFeedback(null);
    setActiveTab('overview');
    try {
      const res = await apiPost('/health', {});
      setHealth(res);
      const allOk = Boolean(res.comfyui && res.comfyui.ok && res.tagger && res.tagger.ok);
      setFeedback({
        tone: allOk ? 'ok' : 'warn',
        text: allOk
          ? '连通性体检通过：ComfyUI 与 PixAI Tagger 均已就绪。'
          : '连通性体检已完成，部分依赖未就绪，请查看下方详情。',
      });
    } catch (err) {
      setFeedback({ tone: 'err', text: '连通性体检请求失败：' + String(err.message || err) });
    } finally {
      setBusyKey('');
    }
  };

  if (loading) {
    return h('div', { className: 'yqm-root' },
      h('div', { className: 'yqm-card' },
        h('p', { className: 'yqm-hint' }, '正在加载 QQ 富媒体控制台数据...')));
  }

  const ttsBackend = String(getVal('ttsBackend', 'fish'));
  const defaultVoiceId = String(getVal('fishDefaultVoiceId', ''));
  const missingCount = Number((stickersData && stickersData.missing) || 0);
  const healableCount = Number((stickersData && stickersData.healable) || 0);
  const stickerIssues = missingCount + healableCount;

  let tabContent = null;
  if (activeTab === 'overview') {
    tabContent = h(OverviewHealthTab, { readonlyInfo, overridesData, health, ttsBackend });
  } else if (activeTab === 'tts') {
    tabContent = h(TtsVoicesTab, {
      getVal,
      setVal,
      currentVoices,
      defaultVoiceId,
      credential,
      targetCredEnv,
      secretInput,
      busyKey,
      onAddVoice: addVoice,
      onRemoveVoice: removeVoice,
      onUpdateVoice: updateVoice,
      onRefreshCredential: () => loadCredential(targetCredEnv).catch(() => {}),
      onSecretInputChange: setSecretInput,
      onSaveCredential: handleSaveCredential,
      onClearCredential: handleClearCredential,
    });
  } else if (activeTab === 'stickers') {
    tabContent = h(StickersTab, {
      stickersData,
      stickerQuery,
      stickerFilter,
      busyKey,
      onStickerQueryChange: setStickerQuery,
      onStickerFilterChange: setStickerFilter,
      onSearchStickers: handleSearchStickers,
      onHealStickers: handleHealStickers,
    });
  } else {
    tabContent = h(LimitsDebounceTab, { getVal, setVal });
  }

  return h('div', { className: 'yqm-root', 'data-plugin-view': PLUGIN_ID },
    h('div', { className: 'yqm-topbar', 'data-section': 'topbar' },
      h('div', { className: 'yqm-topbar-main' },
        h('span', { className: 'yqm-title' }, 'QQ 富媒体控制台'),
        readonlyInfo.yunxiQqConnected
          ? h('span', { className: 'yqm-badge yqm-badge-ok' }, 'QQ 通道已联动')
          : h('span', { className: 'yqm-badge' }, '独立模式'),
        h('span', { className: 'yqm-badge yqm-badge-accent' }, ttsBackend === 'local' ? 'Local TTS' : 'Fish TTS')),
      h('div', { className: 'yqm-topbar-actions' },
        h('button', {
          type: 'button',
          className: 'yqm-btn yqm-btn-sm',
          disabled: busyKey === 'refresh',
          onClick: () => loadAll(false),
        }, busyKey === 'refresh' ? '刷新中...' : '刷新状态'),
        h('button', {
          type: 'button',
          'data-action': 'health-check',
          className: 'yqm-btn yqm-btn-sm yqm-btn-primary',
          disabled: busyKey === 'health',
          onClick: handleHealthCheck,
        }, busyKey === 'health' ? '检测中...' : '立即检测'))),

    feedback
      ? h('div', {
          className: 'yqm-msg yqm-feedback ' + (feedback.tone === 'ok' ? 'yqm-msg-ok' : feedback.tone === 'warn' ? 'yqm-msg-warn' : 'yqm-msg-err'),
          role: 'status',
        },
          h('span', { className: 'yqm-grow' }, feedback.text),
          h('button', {
            type: 'button',
            className: 'yqm-close-btn',
            'aria-label': '关闭提示',
            onClick: () => setFeedback(null),
          }, '×'))
      : null,

    h('div', { className: 'yqm-nav', role: 'tablist', 'aria-label': 'QQ 富媒体功能分区' },
      MEDIA_TABS.map((tab) => h('button', {
        key: tab.id,
        type: 'button',
        role: 'tab',
        'aria-selected': activeTab === tab.id ? 'true' : 'false',
        'data-tab': tab.id,
        className: 'yqm-nav-btn' + (activeTab === tab.id ? ' yqm-nav-btn-active' : ''),
        onClick: () => setActiveTab(tab.id),
      }, tab.id === 'stickers' && stickerIssues > 0 ? (tab.label + ' (' + stickerIssues + ')') : tab.label))),

    tabContent,

    h(StickySaveBar, {
      dirtyCount,
      saving: busyKey === 'save-overrides',
      savingLabel: '保存并刷新工具中...',
      saveLabel: '保存设置并刷新工具描述',
      discardLabel: '放弃修改',
      note: '保存后将自动刷新 AI 工具描述',
      onSave: handleSaveOverrides,
      onDiscard: () => { setDraft({}); setVoicesDraft(null); },
    }));
}

const inject = ['slots'];

function apply(ctx) {
  injectStyle(ctx, MEDIA_EXTRA_CSS);

  const slots = ctx.slots || (typeof ctx.get === 'function' ? ctx.get('slots') : undefined);
  if (!slots || typeof slots.inject !== 'function' || typeof slots.register !== 'function') {
    if (typeof console !== 'undefined' && typeof console.error === 'function') {
      console.error('[yunxi-qq-media] slots service unavailable; settings section not registered');
    }
    return;
  }

  slots.inject('settings.section', () => slots.register(
    {
      name: 'settings.section',
      id: PLUGIN_ID,
      order: 41,
      label: () => 'QQ 富媒体',
    },
    (props) => h(ErrorBoundary, { title: 'QQ 富媒体' }, h(MediaSettingsPanel, props)),
  ));
}
