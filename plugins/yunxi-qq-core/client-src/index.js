function CoreSettingsPanel() {
  const [activeTab, setActiveTab] = useState('overview');
  const [loading, setLoading] = useState(true);
  const [status, setStatus] = useState(null);
  const [sessions, setSessions] = useState([]);
  const [ledgerPath, setLedgerPath] = useState('');
  const [schedules, setSchedules] = useState([]);
  const [scheduleLimits, setScheduleLimits] = useState(null);
  const [scheduleFilter, setScheduleFilter] = useState('all');
  const [overridesData, setOverridesData] = useState(null);
  const [modelsData, setModelsData] = useState(null);
  const [modelDraft, setModelDraft] = useState(null);
  const [draft, setDraft] = useState({});
  const [whitelistChanged, setWhitelistChanged] = useState(false);
  const [resetTitles, setResetTitles] = useState({});
  const [confirmResetKey, setConfirmResetKey] = useState('');
  const [newSched, setNewSched] = useState(DEFAULT_NEW_SCHEDULE);
  const [showCreateSched, setShowCreateSched] = useState(false);
  const [busyKey, setBusyKey] = useState('');
  const [feedback, setFeedback] = useState(null);

  const loadAll = useCallback(async (quiet) => {
    if (!quiet) setBusyKey('refresh');
    try {
      const [st, sess, sched, ov, md] = await Promise.all([
        apiGet('/status'),
        apiGet('/sessions'),
        apiGet('/schedules'),
        apiGet('/overrides'),
        apiGet('/models').catch(() => null),
      ]);
      setStatus(st);
      setSessions(Array.isArray(sess.sessions) ? sess.sessions : []);
      setLedgerPath(String(sess.ledgerPath || ''));
      setSchedules(Array.isArray(sched.schedules) ? sched.schedules : []);
      setScheduleLimits(sched.limits || null);
      setOverridesData(ov);
      if (md && md.ok !== false) setModelsData(md);
      setLoading(false);
    } catch (err) {
      setLoading(false);
      setFeedback({ tone: 'err', text: '加载 QQ 通道数据失败：' + String(err.message || err) });
    } finally {
      if (!quiet) setBusyKey('');
    }
  }, []);

  useEffect(() => {
    loadAll(true);
  }, [loadAll]);

  useEffect(() => {
    const timer = setInterval(() => {
      apiGet('/status').then((st) => setStatus(st)).catch(() => {});
    }, 15000);
    return () => clearInterval(timer);
  }, []);

  const handleRefreshModels = async () => {
    setBusyKey('refresh-models');
    setFeedback(null);
    try {
      const md = await apiGet('/models');
      setModelsData(md);
      setFeedback({ tone: 'ok', text: '已刷新可用模型与思考强度列表。' });
    } catch (err) {
      setFeedback({ tone: 'err', text: '刷新模型列表失败：' + String(err.message || err) });
    } finally {
      setBusyKey('');
    }
  };

  const handleReconnect = async () => {
    setBusyKey('reconnect');
    setFeedback(null);
    try {
      const res = await apiPost('/reconnect', {});
      setFeedback({
        tone: 'ok',
        text: '已触发 OneBot WS 重连' + (res.wsUrl ? '（' + res.wsUrl + '）' : '') + '。',
      });
      setTimeout(() => { loadAll(true); }, 1000);
    } catch (err) {
      setFeedback({ tone: 'err', text: '重连失败：' + String(err.message || err) });
    } finally {
      setBusyKey('');
    }
  };

  const handleConfirmResetSession = async (session) => {
    const key = session.scope + ':' + session.peerId;
    setConfirmResetKey('');
    setBusyKey('reset:' + key);
    setFeedback(null);
    try {
      const title = String(resetTitles[key] || '').trim();
      const payload = { scope: session.scope, peerId: session.peerId };
      if (title) payload.title = title;
      const res = await apiPost('/sessions/reset', payload);
      setResetTitles((prev) => {
        const copy = Object.assign({}, prev);
        delete copy[key];
        return copy;
      });
      setFeedback({
        tone: 'ok',
        text: '已重置 ' + scopeLabel(session.scope) + ' ' + session.peerId + ' 至第 ' + (res.gen != null ? res.gen : '?') + ' 代' + (res.nextTitle ? '（' + res.nextTitle + '）' : '') + '。',
      });
      await loadAll(true);
    } catch (err) {
      setFeedback({ tone: 'err', text: '重置会话失败：' + String(err.message || err) });
    } finally {
      setBusyKey('');
    }
  };

  const handleCreateSchedule = async (e) => {
    if (e && typeof e.preventDefault === 'function') e.preventDefault();
    const peerId = String(newSched.peerId || '').trim();
    const prompt = String(newSched.prompt || '').trim();
    if (!peerId) {
      setFeedback({ tone: 'warn', text: '请填写目标 QQ 号或群号。' });
      return;
    }
    if (!prompt) {
      setFeedback({ tone: 'warn', text: '请填写提醒内容或 AI 唤醒指令。' });
      return;
    }

    const body = {
      scope: newSched.scope === 'group' ? 'group' : 'private',
      peerId,
      kind: newSched.kind,
      mode: newSched.mode === 'text' ? 'text' : 'ai',
      prompt,
    };
    if (String(newSched.label || '').trim()) {
      body.label = String(newSched.label).trim();
    }

    if (newSched.kind === 'once') {
      if (String(newSched.runAt || '').trim()) {
        const dt = new Date(newSched.runAt);
        if (Number.isNaN(dt.getTime())) {
          setFeedback({ tone: 'warn', text: '一次性触发时间格式无效。' });
          return;
        }
        body.runAt = dt.toISOString();
      } else {
        const mins = Number(newSched.delayMinutes);
        if (!Number.isFinite(mins) || mins <= 0) {
          setFeedback({ tone: 'warn', text: '请设置触发时间或大于 0 的延迟分钟数。' });
          return;
        }
        body.delayMinutes = mins;
      }
    } else if (newSched.kind === 'interval') {
      const mins = Number(newSched.intervalMinutes);
      if (!Number.isFinite(mins) || mins <= 0) {
        setFeedback({ tone: 'warn', text: '间隔分钟数必须大于 0。' });
        return;
      }
      body.intervalMinutes = mins;
    } else if (newSched.kind === 'daily') {
      body.timeOfDay = String(newSched.timeOfDay || '09:00').trim();
    } else if (newSched.kind === 'weekly') {
      body.timeOfDay = String(newSched.timeOfDay || '09:00').trim();
      body.daysOfWeek = Array.isArray(newSched.daysOfWeek) ? newSched.daysOfWeek : [];
      if (body.daysOfWeek.length === 0) {
        setFeedback({ tone: 'warn', text: '每周任务请至少选择一个星期。' });
        return;
      }
    } else if (newSched.kind === 'cron') {
      const expr = String(newSched.cron || '').trim();
      if (!expr) {
        setFeedback({ tone: 'warn', text: '请填写 5 段 Cron 表达式。' });
        return;
      }
      body.cron = expr;
    }

    setBusyKey('sched-create');
    setFeedback(null);
    try {
      const res = await apiPost('/schedules', body);
      setNewSched(Object.assign({}, DEFAULT_NEW_SCHEDULE, {
        scope: newSched.scope,
        peerId: newSched.peerId,
      }));
      setShowCreateSched(false);
      setFeedback({
        tone: 'ok',
        text: '定时任务已创建（ID: ' + ((res.schedule && res.schedule.id) || 'ok') + '），立即原子落盘。',
      });
      await loadAll(true);
    } catch (err) {
      setFeedback({ tone: 'err', text: '创建定时任务失败：' + String(err.message || err) });
    } finally {
      setBusyKey('');
    }
  };

  const handleDeleteSchedule = async (sched) => {
    const isInactive = sched.status !== 'active';
    setBusyKey('sched-del:' + sched.id);
    setFeedback(null);
    try {
      const suffix = isInactive ? '?purge=1' : '';
      const res = await apiDelete('/schedules/' + encodeURIComponent(sched.id) + suffix);
      const removed = Boolean(res && res.removed) || isInactive;
      setFeedback({
        tone: 'ok',
        text: removed
          ? '已彻底删除定时任务 ' + sched.id + '。'
          : '已取消定时任务 ' + sched.id + '（再次点击可彻底清除记录）。',
      });
      await loadAll(true);
    } catch (err) {
      setFeedback({ tone: 'err', text: '删除定时任务失败：' + String(err.message || err) });
    } finally {
      setBusyKey('');
    }
  };

  const values = (overridesData && overridesData.values) || {};
  const consistency = (overridesData && overridesData.whitelistConsistency)
    || (status && status.whitelistConsistency)
    || null;

  const providers = Array.isArray(modelsData && modelsData.providers) ? modelsData.providers : [];
  const hostDefault = (modelsData && modelsData.hostDefault) || null;
  const currentModel = {
    provider: String((modelsData && modelsData.current && modelsData.current.provider) != null
      ? modelsData.current.provider
      : (values.provider || '')).trim(),
    model: String((modelsData && modelsData.current && modelsData.current.model) != null
      ? modelsData.current.model
      : (values.model || '')).trim(),
    reasoningEffort: String((modelsData && modelsData.current && modelsData.current.reasoningEffort) != null
      ? modelsData.current.reasoningEffort
      : (values.reasoningEffort || '')).trim(),
  };
  const selProvider = modelDraft ? modelDraft.provider : currentModel.provider;
  const selModel = modelDraft ? modelDraft.model : currentModel.model;
  const selEffort = modelDraft ? modelDraft.reasoningEffort : currentModel.reasoningEffort;
  const isModelDirty = Boolean(
    modelDraft && (
      modelDraft.provider !== currentModel.provider ||
      modelDraft.model !== currentModel.model ||
      modelDraft.reasoningEffort !== currentModel.reasoningEffort
    )
  );
  const ovMap = (overridesData && overridesData.overrides) || {};
  const hasModelOverride = Object.prototype.hasOwnProperty.call(ovMap, 'provider')
    || Object.prototype.hasOwnProperty.call(ovMap, 'model')
    || Object.prototype.hasOwnProperty.call(ovMap, 'reasoningEffort');

  const selectedProviderObj = providers.find((p) => p.id === selProvider) || null;
  const providerModels = selectedProviderObj && Array.isArray(selectedProviderObj.models)
    ? selectedProviderObj.models
    : [];
  const selectedModelObj = providerModels.find((m) => m.id === selModel) || null;

  const hostFallbackModelObj = !selProvider && hostDefault && hostDefault.provider && hostDefault.model
    ? ((providers.find((p) => p.id === hostDefault.provider) || {}).models || [])
        .find((m) => m.id === hostDefault.model) || null
    : null;
  const knownEfforts = Array.isArray(modelsData && modelsData.knownReasoningEfforts) && modelsData.knownReasoningEfforts.length > 0
    ? modelsData.knownReasoningEfforts
    : KNOWN_REASONING_EFFORTS;
  const effortSourceObj = selectedModelObj || hostFallbackModelObj;
  const declaredEfforts = effortSourceObj && Array.isArray(effortSourceObj.reasoningEfforts)
    ? effortSourceObj.reasoningEfforts
    : null;
  const effortOptions = declaredEfforts !== null ? declaredEfforts : knownEfforts;

  const handleProviderChange = (nextProvider) => {
    const pid = String(nextProvider || '').trim();
    if (!pid) {
      setModelDraft({ provider: '', model: '', reasoningEffort: selEffort });
      return;
    }
    const prov = providers.find((p) => p.id === pid);
    const list = prov && Array.isArray(prov.models) ? prov.models : [];
    const nextModel = list.some((m) => m.id === selModel) ? selModel : (list[0] ? list[0].id : '');
    const modelObj = list.find((m) => m.id === nextModel) || null;
    const nextEffort = pickBestEffortForModel(modelObj, selEffort);
    setModelDraft({ provider: pid, model: nextModel, reasoningEffort: nextEffort });
  };

  const handleModelChange = (nextModel) => {
    const mid = String(nextModel || '').trim();
    const modelObj = providerModels.find((m) => m.id === mid) || null;
    const nextEffort = pickBestEffortForModel(modelObj, selEffort);
    setModelDraft({ provider: selProvider, model: mid, reasoningEffort: nextEffort });
  };

  const handleEffortChange = (nextEffort) => {
    setModelDraft({
      provider: selProvider,
      model: selModel,
      reasoningEffort: String(nextEffort || '').trim(),
    });
  };

  const handleSaveModelDefaults = async () => {
    if ((selProvider && !selModel) || (!selProvider && selModel)) {
      setFeedback({ tone: 'warn', text: '服务商与模型必须同时指定，或同时留空以跟随 DSH 全局默认。' });
      return;
    }
    setBusyKey('save-model');
    setFeedback(null);
    try {
      const patch = {
        provider: selProvider,
        model: selModel,
        reasoningEffort: selEffort,
      };
      const res = await apiPost('/overrides', { patch });
      setOverridesData((prev) => Object.assign({}, prev || {}, {
        values: res.values || values,
        overrides: res.overrides || (prev && prev.overrides) || {},
        file: res.file || (prev && prev.file) || '',
        whitelistConsistency: res.whitelistConsistency || consistency,
      }));
      setModelDraft(null);
      const summary = formatModelSummary(selProvider, selModel, selEffort);
      setFeedback({
        tone: 'ok',
        text: '默认模型与思考强度已保存（' + summary + '），原子落盘并即时生效；新建会话或执行 /reset 后将使用新配置。',
      });
      Promise.all([
        apiGet('/models').then((md) => { if (md && md.ok !== false) setModelsData(md); }),
        apiGet('/status').then((st) => setStatus(st)),
      ]).catch(() => {});
    } catch (err) {
      setFeedback({ tone: 'err', text: '保存默认模型失败：' + String(err.message || err) });
    } finally {
      setBusyKey('');
    }
  };

  const handleResetModelDefaults = async () => {
    setBusyKey('reset-model');
    setFeedback(null);
    try {
      const res = await apiPost('/overrides', {
        patch: { provider: null, model: null, reasoningEffort: null },
      });
      setOverridesData((prev) => Object.assign({}, prev || {}, {
        values: res.values || values,
        overrides: res.overrides || (prev && prev.overrides) || {},
        file: res.file || (prev && prev.file) || '',
        whitelistConsistency: res.whitelistConsistency || consistency,
      }));
      setModelDraft(null);
      const nextVals = res.values || {};
      const summary = formatModelSummary(nextVals.provider, nextVals.model, nextVals.reasoningEffort);
      setFeedback({
        tone: 'ok',
        text: '已恢复冷配置默认模型与思考强度（' + summary + '），新建会话或 /reset 后生效。',
      });
      Promise.all([
        apiGet('/models').then((md) => { if (md && md.ok !== false) setModelsData(md); }),
        apiGet('/status').then((st) => setStatus(st)),
      ]).catch(() => {});
    } catch (err) {
      setFeedback({ tone: 'err', text: '恢复默认模型失败：' + String(err.message || err) });
    } finally {
      setBusyKey('');
    }
  };

  const getFieldVal = (key, fallback) => {
    if (Object.prototype.hasOwnProperty.call(draft, key)) return draft[key];
    const v = values[key];
    return v === undefined || v === null ? fallback : v;
  };

  const setFieldVal = (key, val) => {
    if (!ALLOWED_KEY_SET.has(key)) return;
    setDraft((prev) => Object.assign({}, prev, { [key]: val }));
  };

  const dirtyKeys = Object.keys(draft).filter((k) => ALLOWED_KEY_SET.has(k));

  const handleSaveOverrides = async () => {
    if (dirtyKeys.length === 0) {
      setFeedback({ tone: 'ok', text: '没有需要保存的改动。' });
      return;
    }
    const patch = {};
    for (let i = 0; i < dirtyKeys.length; i += 1) {
      const k = dirtyKeys[i];
      const raw = draft[k];
      if (LIST_KEYS.has(k)) {
        patch[k] = Array.isArray(raw) ? raw : toIdList(raw);
      } else if (BOOL_KEYS.has(k)) {
        patch[k] = Boolean(raw);
      } else if (NUM_KEYS.has(k)) {
        const n = Number(raw);
        if (!Number.isFinite(n)) {
          setFeedback({ tone: 'warn', text: '字段 ' + k + ' 需要有效数字。' });
          return;
        }
        patch[k] = n;
      } else {
        patch[k] = String(raw == null ? '' : raw);
      }
    }

    setBusyKey('save-overrides');
    setFeedback(null);
    try {
      const res = await apiPost('/overrides', { patch });
      setOverridesData((prev) => Object.assign({}, prev || {}, {
        values: res.values || values,
        overrides: res.overrides || (prev && prev.overrides) || {},
        file: res.file || (prev && prev.file) || '',
        whitelistConsistency: res.whitelistConsistency || consistency,
      }));
      setDraft({});
      const wlChanged = Boolean(res.whitelistChanged);
      if (wlChanged) setWhitelistChanged(true);
      setFeedback({
        tone: wlChanged ? 'warn' : 'ok',
        text: wlChanged
          ? '热调参已保存（白名单已变更！请记得运行 scripts/capture.ps1 + scripts/deploy.ps1 同步 dsh-mneme 硬墙隔离）。'
          : '热调参已保存并原子写入，即时生效（共更新 ' + (Array.isArray(res.appliedKeys) ? res.appliedKeys.length : dirtyKeys.length) + ' 项）。',
      });
      apiGet('/status').then((st) => setStatus(st)).catch(() => {});
    } catch (err) {
      setFeedback({ tone: 'err', text: '保存热调参失败：' + String(err.message || err) });
    } finally {
      setBusyKey('');
    }
  };

  const fields = {
    renderText: (key, label, opts) => {
      const o = opts || {};
      return h('label', { className: 'yqc-field' },
        h('span', { className: 'yqc-label' }, label),
        h('input', {
          className: 'yqc-input' + (o.mono ? ' yqc-mono' : ''),
          type: o.type || 'text',
          step: o.step,
          min: o.min,
          max: o.max,
          placeholder: o.placeholder || '',
          value: String(getFieldVal(key, o.fallback == null ? '' : o.fallback)),
          onChange: (e) => setFieldVal(key, e.target.value),
        }),
        o.hint ? h('span', { className: 'yqc-hint' }, o.hint) : null);
    },
    renderList: (key, label, opts) => {
      const o = opts || {};
      const val = Object.prototype.hasOwnProperty.call(draft, key)
        ? String(draft[key])
        : fromIdList(values[key]);
      return h('label', { className: 'yqc-field' },
        h('span', { className: 'yqc-label' }, label),
        h('input', {
          className: 'yqc-input yqc-mono',
          type: 'text',
          placeholder: o.placeholder || '用逗号分隔多个号码',
          value: val,
          onChange: (e) => setFieldVal(key, e.target.value),
        }),
        o.hint ? h('span', { className: 'yqc-hint' }, o.hint) : null);
    },
    renderTextarea: (key, label) => h('label', { className: 'yqc-field' },
      h('span', { className: 'yqc-label' }, label),
      h('textarea', {
        className: 'yqc-textarea',
        value: String(getFieldVal(key, '')),
        onChange: (e) => setFieldVal(key, e.target.value),
      })),
    renderToggle: (key, label, hint, fallback) => h('div', { className: 'yqc-toggle-row' },
      h('div', { className: 'yqc-grow' },
        h('div', { className: 'yqc-label' }, label),
        hint ? h('div', { className: 'yqc-hint' }, hint) : null),
      h(SwitchControl, {
        checked: Boolean(getFieldVal(key, Boolean(fallback))),
        onChange: (next) => setFieldVal(key, next),
      })),
    renderModeSelect: (key, label) => h('label', { className: 'yqc-field' },
      h('span', { className: 'yqc-label' }, label),
      h('select', {
        className: 'yqc-select',
        value: String(getFieldVal(key, 'allowlist')),
        onChange: (e) => setFieldVal(key, e.target.value),
      },
        h('option', { value: 'allowlist' }, '白名单模式 (allowlist)'),
        h('option', { value: 'open' }, '全部放行 (open)'),
        h('option', { value: 'disabled' }, '完全关闭 (disabled)'))),
  };

  const connected = Boolean(status && status.connected);
  const filteredSchedules = schedules.filter((s) => {
    if (scheduleFilter === 'active') return s.status === 'active';
    if (scheduleFilter === 'inactive') return s.status !== 'active';
    return true;
  });

  if (loading) {
    return h('div', { className: 'yqc-root' },
      h('div', { className: 'yqc-card' },
        h('p', { className: 'yqc-hint' }, '正在加载 QQ 通道控制台数据...')));
  }

  return h('div', { className: 'yqc-root', 'data-plugin-view': PLUGIN_ID },
    /* Compact Top Status Bar */
    h('div', { className: 'yqc-topbar', 'data-section': 'topbar' },
      h('div', { className: 'yqc-topbar-main' },
        h('span', { className: 'yqc-dot' + (connected ? ' yqc-dot-on' : '') }),
        h('strong', null, connected ? 'OneBot WS 已在线' : 'OneBot WS 未连接'),
        status && (status.selfName || status.selfId)
          ? h('span', { className: 'yqc-badge' },
              status.selfName ? status.selfName + ' (' + (status.selfId || '') + ')' : String(status.selfId))
          : h('span', { className: 'yqc-badge' }, '未登录'),
        h('span', { className: 'yqc-badge yqc-badge-accent yqc-mono' },
          formatModelSummary(currentModel.provider, currentModel.model, currentModel.reasoningEffort))),
      h('div', { className: 'yqc-topbar-actions' },
        h('button', {
          type: 'button',
          className: 'yqc-btn yqc-btn-sm',
          disabled: busyKey === 'refresh',
          onClick: () => loadAll(false),
        }, busyKey === 'refresh' ? '刷新中...' : '刷新状态'),
        h('button', {
          type: 'button',
          className: 'yqc-btn yqc-btn-sm',
          disabled: busyKey === 'reconnect',
          onClick: handleReconnect,
        }, busyKey === 'reconnect' ? '重连中...' : '重连 WS'))),

    /* Global Top Feedback Bar */
    feedback
      ? h('div', {
          className: 'yqc-feedback yqc-msg ' + (feedback.tone === 'ok' ? 'yqc-msg-ok' : feedback.tone === 'warn' ? 'yqc-msg-warn' : 'yqc-msg-err'),
          role: 'status',
          'data-section': 'global-feedback',
        },
          h('span', null, feedback.text),
          h('button', {
            type: 'button',
            className: 'yqc-btn yqc-btn-sm',
            onClick: () => setFeedback(null),
          }, '关闭'))
      : null,

    /* Primary 4-Segment Navigation Bar */
    h('div', { className: 'yqc-nav', role: 'tablist', 'data-section': 'primary-nav' },
      CORE_TABS.map((tab) => h('button', {
        key: tab.id,
        type: 'button',
        role: 'tab',
        'aria-selected': activeTab === tab.id ? 'true' : 'false',
        'data-tab': tab.id,
        className: 'yqc-nav-btn' + (activeTab === tab.id ? ' yqc-nav-btn-active' : ''),
        onClick: () => setActiveTab(tab.id),
      }, tab.label))),

    /* Active Stateless Tab View */
    activeTab === 'overview'
      ? h(OverviewModelTab, {
          status,
          connected,
          sessions,
          ledgerPath,
          schedules,
          consistency,
          whitelistChanged,
          modelState: {
            providers,
            hostDefault,
            currentModel,
            selProvider,
            selModel,
            selEffort,
            isModelDirty,
            hasModelOverride,
            providerModels,
            declaredEfforts,
            effortOptions,
          },
          resetTitles,
          confirmResetKey,
          busyKey,
          onRefreshModels: handleRefreshModels,
          onProviderChange: handleProviderChange,
          onModelChange: handleModelChange,
          onEffortChange: handleEffortChange,
          onSaveModelDefaults: handleSaveModelDefaults,
          onDiscardModelDraft: () => setModelDraft(null),
          onResetModelDefaults: handleResetModelDefaults,
          onResetTitleChange: (key, val) => setResetTitles((prev) => Object.assign({}, prev, { [key]: val })),
          onRequestReset: (key) => setConfirmResetKey(key),
          onCancelReset: () => setConfirmResetKey(''),
          onConfirmReset: handleConfirmResetSession,
        })
      : activeTab === 'schedules'
        ? h(SchedulesTab, {
            schedules,
            filteredSchedules,
            scheduleLimits,
            scheduleFilter,
            showCreateSched,
            newSched,
            busyKey,
            onFilterChange: (next) => setScheduleFilter(next),
            onToggleCreate: () => setShowCreateSched((prev) => !prev),
            onUpdateNewSched: (patch) => setNewSched((prev) => Object.assign({}, prev, patch)),
            onToggleWeekday: (day) => setNewSched((prev) => {
              const cur = Array.isArray(prev.daysOfWeek) ? prev.daysOfWeek : [];
              const next = cur.includes(day) ? cur.filter((d) => d !== day) : cur.concat([day]).sort();
              return Object.assign({}, prev, { daysOfWeek: next });
            }),
            onCreateSchedule: handleCreateSchedule,
            onDeleteSchedule: handleDeleteSchedule,
          })
        : activeTab === 'chat'
          ? h(ChatRulesTab, {
              fields,
              overridesFile: overridesData && overridesData.file ? String(overridesData.file) : '',
            })
          : h(ProactiveAdvancedTab, { fields }),

    /* Bottom Sticky Save Bar */
    h(StickySaveBar, {
      dirtyCount: dirtyKeys.length,
      saving: busyKey === 'save-overrides',
      saveLabel: '立即保存',
      discardLabel: '放弃修改',
      note: overridesData && overridesData.file ? String(overridesData.file) : '',
      onSave: handleSaveOverrides,
      onDiscard: () => setDraft({}),
    }));
}

const inject = ['slots'];

function apply(ctx) {
  injectStyle(ctx, CORE_EXTRA_CSS);

  const slots = ctx.slots || (typeof ctx.get === 'function' ? ctx.get('slots') : undefined);
  if (!slots || typeof slots.inject !== 'function' || typeof slots.register !== 'function') {
    if (typeof console !== 'undefined' && typeof console.error === 'function') {
      console.error('[yunxi-qq-core] slots service unavailable; settings section not registered');
    }
    return;
  }

  slots.inject('settings.section', () => slots.register(
    {
      name: 'settings.section',
      id: PLUGIN_ID,
      order: 40,
      label: () => 'QQ 通道',
    },
    (props) => h(ErrorBoundary, { title: 'QQ 通道' }, h(CoreSettingsPanel, props)),
  ));
}
