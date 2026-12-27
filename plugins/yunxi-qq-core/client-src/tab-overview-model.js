function HardWallBanner(props) {
  const wc = props.consistency;
  const recentlyChanged = Boolean(props.whitelistChanged);
  const checked = wc && wc.checked !== false;
  const missing = Array.isArray(wc && wc.missingInMneme) ? wc.missingInMneme : [];
  const extra = Array.isArray(wc && wc.extraInMneme) ? wc.extraInMneme : [];
  const needsSync = Boolean(
    recentlyChanged
    || (wc && (wc.needsCaptureDeploy || wc.consistent === false))
    || missing.length > 0
    || extra.length > 0
  );

  const expectedCount = wc && Array.isArray(wc.expectedWorkspaces) ? wc.expectedWorkspaces.length : null;
  const configuredCount = wc && Array.isArray(wc.configuredWorkspaces) ? wc.configuredWorkspaces.length : 0;

  if (!needsSync && wc && checked && wc.consistent === true) {
    return h('div', {
      className: 'yqc-hardwall-compact',
      'data-section': 'hardwall-banner',
      'data-hardwall-state': 'healthy',
    },
      h('div', { className: 'yqc-row' },
        h('span', { className: 'yqc-badge yqc-badge-ok' }, '白名单与 dsh-mneme 硬墙一致'),
        expectedCount !== null
          ? h('span', { className: 'yqc-hint' }, '已同步 ' + expectedCount + ' 个工作区')
          : null),
      h('span', { className: 'yqc-hint' }, '记忆隔离状态正常'));
  }

  if (!needsSync) {
    const label = wc && wc.checked === false ? '未检测到 dsh-mneme 硬墙配置' : '硬墙状态：待检查';
    return h('div', {
      className: 'yqc-hardwall-unknown',
      'data-section': 'hardwall-banner',
      'data-hardwall-state': 'unknown',
    },
      h('span', { className: 'yqc-badge' }, label),
      wc && wc.hint ? h('span', { className: 'yqc-hint' }, String(wc.hint)) : null);
  }

  return h('div', {
    className: 'yqc-banner yqc-banner-warn',
    'data-section': 'hardwall-banner',
    'data-hardwall-state': 'drift',
  },
    h('div', { className: 'yqc-card-head' },
      h('div', { className: 'yqc-title' },
        h('span', null, 'dsh-mneme 记忆硬墙一致性'),
        h('span', { className: 'yqc-badge yqc-badge-warn' }, '白名单与 dsh-mneme 硬墙不同步')),
      expectedCount !== null
        ? h('span', { className: 'yqc-hint' },
            '当前预期工作区 ' + expectedCount + ' 个 / mneme 已配置 ' + configuredCount + ' 个')
        : null),
    missing.length > 0
      ? h('div', { className: 'yqc-hint' }, '尚未写入 dsh-mneme 硬墙：', h('span', { className: 'yqc-mono' }, missing.join(', ')))
      : null,
    extra.length > 0
      ? h('div', { className: 'yqc-hint' }, 'dsh-mneme 硬墙多余项：', h('span', { className: 'yqc-mono' }, extra.join(', ')))
      : null,
    wc && wc.hint
      ? h('p', { className: 'yqc-hint' }, String(wc.hint))
      : null,
    h('p', { className: 'yqc-hint' },
      '重要提醒：修改 privateAllow / groupAllow 白名单后，请依次执行 ',
      h('code', { className: 'yqc-mono' }, 'scripts/capture.ps1'),
      ' 与 ',
      h('code', { className: 'yqc-mono' }, 'scripts/deploy.ps1'),
      '，以同步更新 dsh-mneme 的 scopeHardWallWorkspaces 记忆硬墙隔离！'));
}

function OverviewModelTab(props) {
  const {
    status,
    connected,
    sessions,
    ledgerPath,
    schedules,
    consistency,
    whitelistChanged,
    modelState,
    resetTitles,
    confirmResetKey,
    busyKey,
    onRefreshModels,
    onProviderChange,
    onModelChange,
    onEffortChange,
    onSaveModelDefaults,
    onDiscardModelDraft,
    onResetModelDefaults,
    onResetTitleChange,
    onRequestReset,
    onCancelReset,
    onConfirmReset,
  } = props;

  const {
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
  } = modelState;

  return h('div', { className: 'yqc-list', 'data-tab-panel': 'overview' },
    /* 1. Compact WS Telemetry Card */
    h('div', { className: 'yqc-card', 'data-section': 'ws-status' },
      h('div', { className: 'yqc-kv-grid' },
        h('div', { className: 'yqc-kv' },
          h('span', { className: 'yqc-kv-k' }, 'WS 地址（只读冷配置）'),
          h('span', { className: 'yqc-kv-v yqc-mono' }, (status && status.wsUrl) || '—')),
        h('div', { className: 'yqc-kv' },
          h('span', { className: 'yqc-kv-k' }, '在线时长 / 连接时间'),
          h('span', { className: 'yqc-kv-v' },
            connected
              ? formatDuration(status && status.uptimeMs) + ' · ' + formatTime(status && status.connectedSince)
              : '未连接')),
        h('div', { className: 'yqc-kv' },
          h('span', { className: 'yqc-kv-k' }, '重连次数 / 上次断开'),
          h('span', { className: 'yqc-kv-v' },
            String((status && status.reconnectAttempts) || 0) + ' 次 · ' + formatTime(status && status.lastDisconnectAt))),
        h('div', { className: 'yqc-kv' },
          h('span', { className: 'yqc-kv-k' }, '活跃会话 / 定时任务'),
          h('span', { className: 'yqc-kv-v' },
            String((status && status.activeSessions) || sessions.length) + ' 会话 / ' + String((status && status.schedulesCount) || schedules.length) + ' 任务'))),
      status && status.lastError
        ? h('div', { className: 'yqc-msg yqc-msg-err' }, '最近连接异常：' + String(status.lastError))
        : null),

    /* 2. Hard-wall Consistency Status (collapsed badge when healthy, warning banner when drifted) */
    h(HardWallBanner, { consistency, whitelistChanged }),

    /* 3. Default Model & Reasoning Effort Selector */
    h('div', { className: 'yqc-card', 'data-section': 'model-defaults' },
      h('div', { className: 'yqc-card-head' },
        h('div', { className: 'yqc-title' },
          h('span', null, '默认模型与思考强度'),
          h('span', { className: 'yqc-badge yqc-badge-accent yqc-mono' },
            formatModelSummary(currentModel.provider, currentModel.model, currentModel.reasoningEffort)),
          hasModelOverride
            ? h('span', { className: 'yqc-badge yqc-badge-ok' }, '热配置覆盖')
            : h('span', { className: 'yqc-badge' }, '冷配置默认'),
          isModelDirty
            ? h('span', { className: 'yqc-badge yqc-badge-warn' }, '未保存')
            : null),
        h('div', { className: 'yqc-row' },
          h('button', {
            type: 'button',
            className: 'yqc-btn yqc-btn-sm',
            disabled: busyKey === 'refresh-models',
            onClick: onRefreshModels,
          }, busyKey === 'refresh-models' ? '刷新中...' : '刷新模型列表'))),
      h('p', { className: 'yqc-hint' },
        '用于新建会话与执行 /reset 重置会话时的默认模型和思考强度（保存后立即持久化生效；已有在线会话点击下方「一键 /reset」或在 QQ 发送 /reset 即可切换）。',
        hostDefault && hostDefault.provider && hostDefault.model
          ? ' 当前 DSH 全局默认：' + formatModelSummary(hostDefault.provider, hostDefault.model, hostDefault.reasoningEffort) + '。'
          : ''),
      h('div', { className: 'yqc-grid3' },
        h('label', { className: 'yqc-field' },
          h('span', { className: 'yqc-label' }, '服务商 (provider)'),
          h('select', {
            className: 'yqc-select',
            'data-field': 'default-provider',
            value: selProvider,
            onChange: (e) => onProviderChange(e.target.value),
          },
            h('option', { value: '' },
              hostDefault && hostDefault.provider && hostDefault.model
                ? '跟随 DSH 全局默认 (' + hostDefault.provider + ')'
                : '跟随 DSH 全局默认'),
            providers.map((p) => h('option', { key: p.id, value: p.id },
              p.displayName && p.displayName !== p.id ? (p.displayName + ' (' + p.id + ')') : p.id)),
            selProvider && !providers.some((p) => p.id === selProvider)
              ? h('option', { value: selProvider }, selProvider + '（当前配置）')
              : null)),
        h('label', { className: 'yqc-field' },
          h('span', { className: 'yqc-label' }, '默认模型 (model)'),
          h('select', {
            className: 'yqc-select',
            'data-field': 'default-model',
            disabled: !selProvider,
            value: selProvider ? selModel : '',
            onChange: (e) => onModelChange(e.target.value),
          },
            !selProvider
              ? h('option', { value: '' },
                  hostDefault && hostDefault.model
                    ? '跟随 DSH 全局默认 (' + hostDefault.model + ')'
                    : '跟随 DSH 全局默认')
              : [
                  providerModels.length === 0 && !selModel
                    ? h('option', { key: '__empty', value: '' }, '该服务商暂无可用模型')
                    : null,
                  providerModels.map((m) => h('option', { key: m.id, value: m.id },
                    m.name && m.name !== m.id ? (m.name + ' (' + m.id + ')') : m.id)),
                  selModel && !providerModels.some((m) => m.id === selModel)
                    ? h('option', { key: '__custom', value: selModel }, selModel + '（当前配置）')
                    : null,
                ])),
        h('label', { className: 'yqc-field' },
          h('span', { className: 'yqc-label' }, '思考强度 (reasoningEffort)'),
          h('select', {
            className: 'yqc-select',
            'data-field': 'default-reasoning-effort',
            value: selEffort,
            onChange: (e) => onEffortChange(e.target.value),
          },
            h('option', { value: '' }, effortLabel('')),
            effortOptions.map((ef) => h('option', { key: ef, value: ef }, effortLabel(ef))),
            selEffort && !effortOptions.includes(selEffort)
              ? h('option', { value: selEffort }, effortLabel(selEffort) + '（当前配置）')
              : null))),
      declaredEfforts !== null && declaredEfforts.length === 0
        ? h('p', { className: 'yqc-hint' }, '提示：所选模型未声明思考强度档位，建议保持「跟随默认 / 不指定」。')
        : null,
      h('div', { className: 'yqc-row' },
        h('button', {
          type: 'button',
          className: 'yqc-btn yqc-btn-primary',
          disabled: busyKey === 'save-model' || !isModelDirty,
          onClick: onSaveModelDefaults,
        }, busyKey === 'save-model' ? '保存中...' : '保存默认模型'),
        isModelDirty
          ? h('button', {
              type: 'button',
              className: 'yqc-btn',
              onClick: onDiscardModelDraft,
            }, '放弃修改')
          : null,
        hasModelOverride
          ? h('button', {
              type: 'button',
              className: 'yqc-btn',
              disabled: busyKey === 'reset-model',
              onClick: onResetModelDefaults,
            }, busyKey === 'reset-model' ? '恢复中...' : '恢复冷配置默认')
          : null)),

    /* 4. Active Sessions Ledger + Inline Two-Step /reset Confirmation */
    h('div', { className: 'yqc-card', 'data-section': 'sessions' },
      h('div', { className: 'yqc-card-head' },
        h('div', { className: 'yqc-title' },
          h('span', null, '活跃会话账本'),
          h('span', { className: 'yqc-badge' }, sessions.length + ' 条')),
        ledgerPath ? h('span', { className: 'yqc-hint yqc-mono' }, ledgerPath) : null),
      sessions.length === 0
        ? h('p', { className: 'yqc-hint' }, '当前暂无已登记的 QQ 会话，收到消息后将自动建账。')
        : h('div', { className: 'yqc-list' },
            sessions.map((s) => {
              const key = s.scope + ':' + s.peerId;
              const resetting = busyKey === 'reset:' + key;
              const confirming = confirmResetKey === key;
              return h('div', { key, className: 'yqc-item', 'data-session-key': key },
                h('div', { className: 'yqc-session-meta' },
                  h('span', { className: 'yqc-badge yqc-badge-accent' }, scopeLabel(s.scope)),
                  h('strong', { className: 'yqc-mono' }, String(s.peerId)),
                  s.label ? h('span', { className: 'yqc-hint' }, String(s.label)) : null,
                  h('span', { className: 'yqc-badge' }, '第 ' + String(s.gen == null ? 0 : s.gen) + ' 代'),
                  s.busy ? h('span', { className: 'yqc-badge yqc-badge-warn' }, '生成中') : null,
                  s.active ? h('span', { className: 'yqc-badge yqc-badge-ok' }, '在线') : null),
                h('div', { className: 'yqc-row' },
                  h('span', { className: 'yqc-hint yqc-mono', title: String(s.sessionId || '') },
                    'sessionId: ' + (s.sessionId ? String(s.sessionId).slice(0, 24) : '未创建')),
                  s.provider && s.model
                    ? h('span', { className: 'yqc-hint yqc-mono' },
                        '模型: ' + s.provider + '/' + s.model + (s.reasoningEffort ? ' (' + s.reasoningEffort + ')' : ''))
                    : null,
                  h('span', { className: 'yqc-hint' }, '轮次: ' + String(s.turns || 0)),
                  s.promptTokens
                    ? h('span', { className: 'yqc-hint' },
                        'Token: ' + s.promptTokens + (s.contextWindow ? ' / ' + s.contextWindow : ''))
                    : null,
                  h('span', { className: 'yqc-hint' }, '最近活跃: ' + formatTime(s.lastActive))),
                h('div', { className: 'yqc-session-actions' },
                  h('input', {
                    className: 'yqc-input',
                    style: { maxWidth: '220px', minHeight: '28px', padding: '4px 8px' },
                    type: 'text',
                    placeholder: '可选新标题（重置时生效）',
                    value: resetTitles[key] || '',
                    onChange: (e) => onResetTitleChange(key, e.target.value),
                  }),
                  confirming
                    ? h('div', { className: 'yqc-confirm-row', 'data-reset-confirm': key },
                        h('span', { className: 'yqc-hint' }, '确认开启新一代次会话？'),
                        h('button', {
                          type: 'button',
                          className: 'yqc-btn yqc-btn-sm yqc-btn-danger',
                          disabled: resetting,
                          onClick: () => onConfirmReset(s),
                        }, resetting ? '重置中...' : '确认重置'),
                        h('button', {
                          type: 'button',
                          className: 'yqc-btn yqc-btn-sm',
                          disabled: resetting,
                          onClick: onCancelReset,
                        }, '取消'))
                    : h('button', {
                        type: 'button',
                        className: 'yqc-btn yqc-btn-sm yqc-btn-danger',
                        disabled: resetting,
                        onClick: () => onRequestReset(key),
                      }, resetting ? '重置中...' : '一键 /reset')));
            }))));
}
