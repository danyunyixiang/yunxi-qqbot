const CORE_EXTRA_CSS = [
  '.yqc-days{display:flex;flex-wrap:wrap;gap:6px}',
  '.yqc-day{display:inline-flex;align-items:center;gap:5px;font-size:11px;font-weight:500;padding:4px 9px;border:1px solid var(--yqc-border-subtle);border-radius:999px;cursor:pointer;background:color-mix(in srgb,var(--yqc-input) 70%,transparent);transition:border-color .16s ease,background .16s ease,color .16s ease}',
  '.yqc-day:hover{border-color:var(--yqc-accent-border);background:var(--yqc-hover)}',
  '.yqc-day:has(input:checked){border-color:var(--yqc-accent-border);background:var(--yqc-accent-soft);color:var(--yqc-accent)}',
  '.yqc-hardwall-compact{display:flex;flex-wrap:wrap;align-items:center;justify-content:space-between;gap:8px;padding:9px 13px;border-radius:11px;border:1px solid color-mix(in srgb,var(--yqc-ok) 30%,transparent);background:color-mix(in srgb,var(--yqc-ok) 7%,transparent)}',
  '.yqc-hardwall-unknown{display:flex;flex-wrap:wrap;align-items:center;justify-content:space-between;gap:8px;padding:9px 13px;border-radius:11px;border:1px solid var(--yqc-border-subtle);background:var(--yqc-bg)}',
  '.yqc-card[data-section="model-defaults"]{border-color:color-mix(in srgb,var(--yqc-accent) 26%,var(--yqc-border));background:linear-gradient(180deg,color-mix(in srgb,var(--yqc-accent) 4%,var(--yqc-bg)),var(--yqc-bg) 42%)}',
  '.yqc-session-meta{display:flex;flex-wrap:wrap;align-items:center;gap:6px}',
  '.yqc-session-actions{display:flex;flex-wrap:wrap;align-items:center;justify-content:space-between;gap:8px;padding-top:8px;border-top:1px dashed var(--yqc-border-subtle)}',
  '.yqc-confirm-row{display:flex;flex-wrap:wrap;align-items:center;gap:6px;padding:3px 8px;border-radius:8px;border:1px solid color-mix(in srgb,var(--yqc-err) 26%,transparent);background:color-mix(in srgb,var(--yqc-err) 6%,transparent)}',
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
