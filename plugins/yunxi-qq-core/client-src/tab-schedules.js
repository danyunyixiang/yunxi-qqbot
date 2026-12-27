function SchedulesTab(props) {
  const {
    schedules,
    filteredSchedules,
    scheduleLimits,
    scheduleFilter,
    showCreateSched,
    newSched,
    busyKey,
    onFilterChange,
    onToggleCreate,
    onUpdateNewSched,
    onToggleWeekday,
    onCreateSchedule,
    onDeleteSchedule,
  } = props;

  return h('div', { className: 'yqc-list', 'data-tab-panel': 'schedules' },
    h('div', { className: 'yqc-card', 'data-section': 'schedules' },
      h('div', { className: 'yqc-card-head' },
        h('div', { className: 'yqc-title' },
          h('span', null, '持久化定时任务'),
          h('span', { className: 'yqc-badge' }, schedules.length + ' 条')),
        h('div', { className: 'yqc-row' },
          h('div', { className: 'yqc-tabs' },
            [
              { id: 'all', text: '全部' },
              { id: 'active', text: '运行中' },
              { id: 'inactive', text: '已结束' },
            ].map((tab) => h('button', {
              key: tab.id,
              type: 'button',
              className: 'yqc-tab' + (scheduleFilter === tab.id ? ' yqc-tab-active' : ''),
              onClick: () => onFilterChange(tab.id),
            }, tab.text))),
          h('button', {
            type: 'button',
            className: 'yqc-btn yqc-btn-sm yqc-btn-primary',
            onClick: onToggleCreate,
          }, showCreateSched ? '收起新建表单' : '+ 新建定时任务'))),
      scheduleLimits
        ? h('p', { className: 'yqc-hint' },
            '配额上限：总计 ' + scheduleLimits.maxTotal + ' 条 / 单会话 ' + scheduleLimits.maxPerPeer + ' 条 · 离线 Misfire 宽限 ' + formatDuration(scheduleLimits.misfireGraceMs))
        : null,
      showCreateSched
        ? h('form', { className: 'yqc-item', onSubmit: onCreateSchedule },
            h('div', { className: 'yqc-subtitle' }, '创建新的持久化定时任务'),
            h('div', { className: 'yqc-grid3' },
              h('label', { className: 'yqc-field' },
                h('span', { className: 'yqc-label' }, '会话类型'),
                h('select', {
                  className: 'yqc-select',
                  value: newSched.scope,
                  onChange: (e) => onUpdateNewSched({ scope: e.target.value }),
                },
                  h('option', { value: 'private' }, '私聊 (private)'),
                  h('option', { value: 'group' }, '群聊 (group)'))),
              h('label', { className: 'yqc-field' },
                h('span', { className: 'yqc-label' }, '目标 QQ / 群号'),
                h('input', {
                  className: 'yqc-input yqc-mono',
                  type: 'text',
                  placeholder: '输入白名单 QQ 号或群号',
                  value: newSched.peerId,
                  onChange: (e) => onUpdateNewSched({ peerId: e.target.value }),
                })),
              h('label', { className: 'yqc-field' },
                h('span', { className: 'yqc-label' }, '备注名称（可选）'),
                h('input', {
                  className: 'yqc-input',
                  type: 'text',
                  placeholder: '例如：早安问候',
                  value: newSched.label,
                  onChange: (e) => onUpdateNewSched({ label: e.target.value }),
                }))),
            h('div', { className: 'yqc-grid2' },
              h('label', { className: 'yqc-field' },
                h('span', { className: 'yqc-label' }, '调度类型'),
                h('select', {
                  className: 'yqc-select',
                  value: newSched.kind,
                  onChange: (e) => onUpdateNewSched({ kind: e.target.value }),
                },
                  h('option', { value: 'once' }, '一次性 (once)'),
                  h('option', { value: 'interval' }, '固定间隔 (interval)'),
                  h('option', { value: 'daily' }, '每日定时 (daily)'),
                  h('option', { value: 'weekly' }, '每周定时 (weekly)'),
                  h('option', { value: 'cron' }, 'Cron 表达式 (cron)'))),
              h('label', { className: 'yqc-field' },
                h('span', { className: 'yqc-label' }, '触发模式'),
                h('select', {
                  className: 'yqc-select',
                  value: newSched.mode,
                  onChange: (e) => onUpdateNewSched({ mode: e.target.value }),
                },
                  h('option', { value: 'ai' }, 'AI 唤醒模式（按人设自然开口）'),
                  h('option', { value: 'text' }, '纯文本直发模式（零 Token）')))),
            newSched.kind === 'once'
              ? h('div', { className: 'yqc-grid2' },
                  h('label', { className: 'yqc-field' },
                    h('span', { className: 'yqc-label' }, '指定触发时间（优先）'),
                    h('input', {
                      className: 'yqc-input',
                      type: 'datetime-local',
                      value: newSched.runAt,
                      onChange: (e) => onUpdateNewSched({ runAt: e.target.value }),
                    })),
                  h('label', { className: 'yqc-field' },
                    h('span', { className: 'yqc-label' }, '或延迟分钟数（留空时间时生效）'),
                    h('input', {
                      className: 'yqc-input',
                      type: 'number',
                      min: '1',
                      value: newSched.delayMinutes,
                      onChange: (e) => onUpdateNewSched({ delayMinutes: e.target.value }),
                    })))
              : null,
            newSched.kind === 'interval'
              ? h('label', { className: 'yqc-field' },
                  h('span', { className: 'yqc-label' }, '重复间隔（分钟）'),
                  h('input', {
                    className: 'yqc-input',
                    type: 'number',
                    min: '1',
                    value: newSched.intervalMinutes,
                    onChange: (e) => onUpdateNewSched({ intervalMinutes: e.target.value }),
                  }))
              : null,
            newSched.kind === 'daily' || newSched.kind === 'weekly'
              ? h('label', { className: 'yqc-field' },
                  h('span', { className: 'yqc-label' }, '触发时刻 (HH:mm)'),
                  h('input', {
                    className: 'yqc-input yqc-mono',
                    type: 'time',
                    value: newSched.timeOfDay,
                    onChange: (e) => onUpdateNewSched({ timeOfDay: e.target.value }),
                  }))
              : null,
            newSched.kind === 'weekly'
              ? h('div', { className: 'yqc-field' },
                  h('span', { className: 'yqc-label' }, '选择星期'),
                  h('div', { className: 'yqc-days' },
                    WEEKDAY_LABELS.map((w) => {
                      const checked = Array.isArray(newSched.daysOfWeek) && newSched.daysOfWeek.includes(w.day);
                      return h('label', { key: w.day, className: 'yqc-day' },
                        h('input', {
                          type: 'checkbox',
                          checked,
                          onChange: () => onToggleWeekday(w.day),
                        }),
                        h('span', null, w.label));
                    })))
              : null,
            newSched.kind === 'cron'
              ? h('label', { className: 'yqc-field' },
                  h('span', { className: 'yqc-label' }, '5 段 Cron 表达式（分 时 日 月 周）'),
                  h('input', {
                    className: 'yqc-input yqc-mono',
                    type: 'text',
                    placeholder: '0 9 * * *',
                    value: newSched.cron,
                    onChange: (e) => onUpdateNewSched({ cron: e.target.value }),
                  }))
              : null,
            h('label', { className: 'yqc-field' },
              h('span', { className: 'yqc-label' }, newSched.mode === 'text' ? '直发提醒文案' : 'AI 唤醒提示词'),
              h('textarea', {
                className: 'yqc-textarea',
                placeholder: newSched.mode === 'text' ? '到点直接发送给对方的纯文本内容' : '告诉 AI 到点后应该自然提起的话题或提醒事项',
                value: newSched.prompt,
                onChange: (e) => onUpdateNewSched({ prompt: e.target.value }),
              })),
            h('div', { className: 'yqc-row' },
              h('button', {
                type: 'submit',
                className: 'yqc-btn yqc-btn-primary',
                disabled: busyKey === 'sched-create',
              }, busyKey === 'sched-create' ? '创建中...' : '确认创建'),
              h('button', {
                type: 'button',
                className: 'yqc-btn',
                onClick: onToggleCreate,
              }, '取消')))
        : null,
      filteredSchedules.length === 0
        ? h('p', { className: 'yqc-hint' }, '当前筛选下没有定时任务。')
        : h('div', { className: 'yqc-list' },
            filteredSchedules.map((sc) => {
              const badge = scheduleStatusBadge(sc.status);
              const deleting = busyKey === 'sched-del:' + sc.id;
              return h('div', { key: sc.id, className: 'yqc-item' },
                h('div', { className: 'yqc-card-head' },
                  h('div', { className: 'yqc-row' },
                    h('span', { className: badge.cls }, badge.text),
                    h('span', { className: 'yqc-badge yqc-badge-accent' }, scopeLabel(sc.scope) + ' ' + sc.peerId),
                    h('span', { className: 'yqc-badge' }, scheduleKindLabel(sc.kind)),
                    h('span', { className: 'yqc-badge' }, sc.mode === 'text' ? '纯文本' : 'AI 唤醒'),
                    sc.label ? h('span', { className: 'yqc-hint' }, sc.label) : null),
                  h('button', {
                    type: 'button',
                    className: 'yqc-btn yqc-btn-sm yqc-btn-danger',
                    disabled: deleting,
                    onClick: () => onDeleteSchedule(sc),
                  }, deleting ? '处理中...' : (sc.status === 'active' ? '取消任务' : '彻底清除'))),
                h('div', null, String(sc.prompt || '')),
                h('div', { className: 'yqc-row' },
                  h('span', { className: 'yqc-hint yqc-mono' }, 'ID: ' + sc.id),
                  h('span', { className: 'yqc-hint' }, '下次触发: ' + formatTime(sc.nextRunAt)),
                  sc.lastRunAt ? h('span', { className: 'yqc-hint' }, '上次执行: ' + formatTime(sc.lastRunAt)) : null,
                  h('span', { className: 'yqc-hint' }, '已触发: ' + String(sc.runCount || 0) + ' 次')),
                sc.misfireReason
                  ? h('div', { className: 'yqc-msg yqc-msg-warn' }, 'Misfire 说明：' + String(sc.misfireReason))
                  : null);
            }))));
}
