const CORE_EXTRA_CSS = [
  '.yqc-days{display:flex;flex-wrap:wrap;gap:6px}',
  '.yqc-day{display:inline-flex;align-items:center;gap:4px;font-size:11px;padding:3px 7px;border:1px solid var(--yqc-border);border-radius:6px;cursor:pointer;background:var(--yqc-bg)}',
  '.yqc-hardwall-compact{display:flex;flex-wrap:wrap;align-items:center;justify-content:space-between;gap:8px;padding:8px 12px;border-radius:9px;border:1px solid rgba(22,163,74,.35);background:rgba(22,163,74,.07)}',
  '.yqc-hardwall-unknown{display:flex;flex-wrap:wrap;align-items:center;justify-content:space-between;gap:8px;padding:8px 12px;border-radius:9px;border:1px solid var(--yqc-border);background:var(--yqc-bg)}',
  '.yqc-session-meta{display:flex;flex-wrap:wrap;align-items:center;gap:6px}',
  '.yqc-session-actions{display:flex;flex-wrap:wrap;align-items:center;justify-content:space-between;gap:8px;padding-top:6px;border-top:1px dashed var(--yqc-border)}',
  '.yqc-confirm-row{display:flex;flex-wrap:wrap;align-items:center;gap:6px}',
].join('');

const ui = createUiPrimitives({
  React,
  prefix: 'yqc',
  styleId: PLUGIN_ID,
  pluginId: PLUGIN_ID,
  apiBase: API_BASE,
  defaultTitle: 'QQ 通道',
});

const {
  injectStyle,
  apiRequest,
  apiGet,
  apiPost,
  apiDelete,
  ErrorBoundary,
  SwitchControl,
  StickySaveBar,
} = ui;
