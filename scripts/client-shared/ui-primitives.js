// Shared zero-dep browser UI primitives for yunxi-qq-* settings consoles.
// Embedded into ModuleLoader bundles by scripts/build-clients.mjs (no ESM syntax).
function createUiPrimitives(opts) {
  const cfg = opts || {};
  const React = cfg.React;
  if (!React || typeof React.createElement !== 'function' || typeof React.Component !== 'function') {
    throw new Error('createUiPrimitives requires React with createElement and Component');
  }
  const h = React.createElement;
  const p = String(cfg.prefix || '').replace(/-+$/, '');
  if (!p) throw new Error('createUiPrimitives requires a non-empty CSS prefix');
  const cssId = String(cfg.styleId || cfg.pluginId || p);
  const tag = String(cfg.pluginId || cssId);
  const apiBase = String(cfg.apiBase || '').replace(/\/+$/, '');
  const fallbackTitle = String(cfg.defaultTitle || tag);

  const baseCss = [
    '.' + p + '-root{width:100%;max-width:820px;display:flex;flex-direction:column;gap:14px;padding:2px 0 18px;font-size:13px;line-height:1.55;color:var(--dsw-alias-label-primary);--' + p + '-accent:var(--dsw-alias-state-business-primary,#3964fe);--' + p + '-border:var(--dsw-alias-border-l2,rgba(128,128,128,.24));--' + p + '-bg:var(--dsw-alias-bg-layer-2,rgba(128,128,128,.06));--' + p + '-input:var(--dsw-alias-bg-layer-3,rgba(128,128,128,.1));--' + p + '-muted:var(--dsw-alias-label-tertiary,#8b95a5);--' + p + '-ok:#16a34a;--' + p + '-warn:#d97706;--' + p + '-err:var(--dsw-alias-state-error-primary,#dc2626)}.' + p + '-root *{box-sizing:border-box;min-width:0}',
    '.' + p + '-topbar{display:flex;flex-wrap:wrap;align-items:center;justify-content:space-between;gap:8px;padding:10px 14px;border:1px solid var(--' + p + '-border);border-radius:10px;background:var(--' + p + '-bg)}.' + p + '-topbar-main,.' + p + '-topbar-actions{display:flex;flex-wrap:wrap;align-items:center;gap:8px}.' + p + '-feedback{display:flex;align-items:center;justify-content:space-between;gap:8px}',
    '.' + p + '-nav{display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:6px;padding:4px;border:1px solid var(--' + p + '-border);border-radius:10px;background:var(--' + p + '-bg)}.' + p + '-nav-btn{border:1px solid transparent;background:transparent;color:inherit;border-radius:7px;padding:7px 10px;min-height:34px;font:inherit;font-size:12px;font-weight:500;cursor:pointer;text-align:center;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}.' + p + '-nav-btn:hover{border-color:var(--' + p + '-border);background:var(--' + p + '-input)}.' + p + '-nav-btn-active{border-color:var(--' + p + '-accent);background:var(--' + p + '-accent);color:#fff}',
    '.' + p + '-sticky-bar{position:sticky;bottom:0;z-index:20;display:flex;flex-wrap:wrap;align-items:center;justify-content:space-between;gap:10px;padding:10px 14px;border-radius:10px;border:1px solid var(--' + p + '-accent);background:var(--dsw-alias-bg-layer-1,var(--' + p + '-bg));box-shadow:0 4px 16px rgba(0,0,0,.2)}.' + p + '-sticky-info,.' + p + '-sticky-actions{display:flex;flex-wrap:wrap;align-items:center;gap:8px}',
    '.' + p + '-card{border:1px solid var(--' + p + '-border);border-radius:10px;background:var(--' + p + '-bg);padding:12px 14px;display:flex;flex-direction:column;gap:10px}.' + p + '-card-head{display:flex;flex-wrap:wrap;align-items:center;justify-content:space-between;gap:8px}',
    '.' + p + '-title{font-size:14px;font-weight:600;display:flex;align-items:center;gap:8px}.' + p + '-subtitle{font-size:12px;font-weight:600;color:var(--dsw-alias-label-secondary,inherit);margin-top:4px}.' + p + '-hint{font-size:12px;color:var(--' + p + '-muted);margin:0;line-height:1.5}',
    '.' + p + '-row{display:flex;flex-wrap:wrap;align-items:center;gap:8px}.' + p + '-grow{flex:1;min-width:0}.' + p + '-list{display:flex;flex-direction:column;gap:8px}.' + p + '-item{border:1px solid var(--' + p + '-border);border-radius:8px;padding:9px 11px;background:var(--' + p + '-input);display:flex;flex-direction:column;gap:6px}',
    '.' + p + '-grid2{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:10px}.' + p + '-grid3{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:10px}.' + p + '-grid4{display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:8px}@media (max-width:560px){.' + p + '-grid2,.' + p + '-grid3,.' + p + '-grid4{grid-template-columns:1fr}.' + p + '-nav{grid-template-columns:repeat(2,minmax(0,1fr))}}',
    '.' + p + '-field{display:flex;flex-direction:column;gap:4px}.' + p + '-label{font-size:12px;font-weight:500;color:var(--dsw-alias-label-secondary,inherit)}.' + p + '-input,.' + p + '-select,.' + p + '-textarea{width:100%;border:1px solid var(--' + p + '-border);border-radius:7px;background:var(--' + p + '-input);color:inherit;font:inherit;font-size:12px;padding:7px 9px;min-height:34px}.' + p + '-textarea{min-height:68px;resize:vertical;line-height:1.5}.' + p + '-input:focus,.' + p + '-select:focus,.' + p + '-textarea:focus{outline:none;border-color:var(--' + p + '-accent)}.' + p + '-mono{font-family:ui-monospace,SFMono-Regular,Menlo,Consolas,monospace;font-size:11px}',
    '.' + p + '-btn{border:1px solid var(--' + p + '-border);background:var(--' + p + '-input);color:inherit;border-radius:7px;padding:6px 12px;min-height:32px;font:inherit;font-size:12px;cursor:pointer;white-space:nowrap}.' + p + '-btn:hover:not(:disabled){border-color:var(--' + p + '-accent)}.' + p + '-btn:disabled{opacity:.5;cursor:default}.' + p + '-btn-primary{background:var(--' + p + '-accent);border-color:var(--' + p + '-accent);color:#fff}.' + p + '-btn-danger{color:var(--' + p + '-err);border-color:rgba(220,38,38,.35)}.' + p + '-btn-sm{padding:4px 9px;min-height:26px;font-size:11px}',
    '.' + p + '-dot{width:9px;height:9px;border-radius:50%;background:#9ca3af;flex:none;display:inline-block}.' + p + '-dot-on{background:var(--' + p + '-ok);box-shadow:0 0 0 3px rgba(22,163,74,.2)}',
    '.' + p + '-badge{display:inline-flex;align-items:center;gap:4px;font-size:11px;font-weight:500;padding:2px 8px;border-radius:999px;border:1px solid var(--' + p + '-border);background:var(--' + p + '-input);color:var(--' + p + '-muted)}.' + p + '-badge-ok{color:var(--' + p + '-ok);border-color:rgba(22,163,74,.38);background:rgba(22,163,74,.1)}.' + p + '-badge-warn{color:var(--' + p + '-warn);border-color:rgba(217,119,6,.42);background:rgba(217,119,6,.1)}.' + p + '-badge-err{color:var(--' + p + '-err);border-color:rgba(220,38,38,.4);background:rgba(220,38,38,.1)}.' + p + '-badge-accent{color:var(--' + p + '-accent);border-color:rgba(57,100,254,.38);background:rgba(57,100,254,.1)}',
    '.' + p + '-banner{border-radius:9px;padding:10px 12px;border:1px solid var(--' + p + '-border);display:flex;flex-direction:column;gap:6px}.' + p + '-banner-ok{border-color:rgba(22,163,74,.35);background:rgba(22,163,74,.07)}.' + p + '-banner-warn{border-color:rgba(217,119,6,.48);background:rgba(217,119,6,.1)}.' + p + '-banner-info{border-color:var(--' + p + '-border);background:var(--' + p + '-bg)}',
    '.' + p + '-kv-grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(145px,1fr));gap:8px}.' + p + '-kv{padding:7px 9px;border-radius:7px;background:var(--' + p + '-input);border:1px solid var(--' + p + '-border);display:flex;flex-direction:column;gap:2px}.' + p + '-kv-k{font-size:11px;color:var(--' + p + '-muted)}.' + p + '-kv-v{font-size:12px;font-weight:500;word-break:break-all}',
    '.' + p + '-tabs{display:flex;flex-wrap:wrap;gap:6px}.' + p + '-tab{border:1px solid var(--' + p + '-border);background:var(--' + p + '-bg);color:inherit;border-radius:999px;padding:4px 11px;font-size:12px;cursor:pointer}.' + p + '-tab-active{border-color:var(--' + p + '-accent);background:var(--' + p + '-accent);color:#fff}',
    '.' + p + '-toggle-row{display:flex;align-items:center;justify-content:space-between;gap:10px;padding:4px 0}.' + p + '-switch{position:relative;width:36px;height:20px;border-radius:10px;border:0;background:rgba(128,128,128,.35);cursor:pointer;flex:none;padding:0;transition:background .15s}.' + p + '-switch-on{background:var(--' + p + '-accent)}.' + p + '-switch span{position:absolute;top:2px;left:2px;width:16px;height:16px;border-radius:50%;background:#fff;transition:left .15s;display:block}.' + p + '-switch-on span{left:18px}',
    '.' + p + '-msg{font-size:12px;padding:8px 10px;border-radius:8px;border:1px solid var(--' + p + '-border);background:var(--' + p + '-input);word-break:break-word}.' + p + '-msg-ok{color:var(--' + p + '-ok);border-color:rgba(22,163,74,.38)}.' + p + '-msg-warn{color:var(--' + p + '-warn);border-color:rgba(217,119,6,.42)}.' + p + '-msg-err{color:var(--' + p + '-err);border-color:rgba(220,38,38,.4)}',
    '.' + p + '-details{border-top:1px solid var(--' + p + '-border);padding-top:8px}.' + p + '-details summary{cursor:pointer;font-size:12px;font-weight:600;color:var(--dsw-alias-label-secondary,inherit);padding:4px 0}',
    '.' + p + '-error-boundary{border:1px solid rgba(220,38,38,.45);border-radius:10px;padding:14px;background:rgba(220,38,38,.08);color:var(--dsw-alias-label-primary);display:flex;flex-direction:column;gap:8px}.' + p + '-error-title{font-size:14px;font-weight:600;color:var(--dsw-alias-state-error-primary,#dc2626)}.' + p + '-error-detail{font-size:12px;font-family:ui-monospace,SFMono-Regular,Menlo,Consolas,monospace;word-break:break-all}',
  ].join('');

  function injectStyle(ctx, extraCss) {
    if (typeof document === 'undefined') return;
    const mount = () => {
      if (document.querySelector('style[data-plugin-css="' + cssId + '"]')) return () => {};
      const style = document.createElement('style');
      style.setAttribute('data-plugin', cssId);
      style.setAttribute('data-plugin-css', cssId);
      style.textContent = extraCss ? (baseCss + String(extraCss)) : baseCss;
      document.head.appendChild(style);
      return () => style.remove();
    };
    if (ctx && typeof ctx.effect === 'function') ctx.effect(mount, cssId + ': styles');
    else mount();
  }

  async function apiRequest(path, options) {
    const opts = Object.assign({ credentials: 'same-origin' }, options || {});
    const res = await fetch(apiBase + path, opts);
    let data = null;
    const ct = res.headers && typeof res.headers.get === 'function' ? String(res.headers.get('content-type') || '') : '';
    if (ct.includes('application/json')) {
      data = await res.json().catch(() => null);
    } else {
      const text = await res.text().catch(() => '');
      try { data = text ? JSON.parse(text) : null; } catch { data = text ? { error: text.slice(0, 200) } : null; }
    }
    if (!res.ok || (data && data.ok === false)) {
      const why = (data && data.error) ? String(data.error)
        : res.status === 401 ? '未登录或无权限'
        : res.status === 403 ? '请求被安全策略拦截'
        : 'HTTP ' + res.status;
      const err = new Error(why);
      err.status = res.status;
      err.payload = data;
      throw err;
    }
    return data || {};
  }

  const apiGet = (path) => apiRequest(path, { method: 'GET' });
  const apiPost = (path, body) => apiRequest(path, {
    method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body || {}),
  });
  const apiDelete = (path) => apiRequest(path, { method: 'DELETE' });

  class ErrorBoundary extends React.Component {
    constructor(props) { super(props); this.state = { hasError: false, error: null }; }
    static getDerivedStateFromError(error) { return { hasError: true, error: error || new Error('界面渲染异常') }; }
    componentDidCatch(error, info) {
      if (typeof console !== 'undefined' && typeof console.error === 'function') console.error('[' + tag + '] UI render error:', error, info);
    }
    render() {
      if (!this.state.hasError) return this.props.children;
      const detail = this.state.error && this.state.error.message ? String(this.state.error.message) : String(this.state.error || '未知错误');
      return h('div', { className: p + '-error-boundary', role: 'alert' },
        h('div', { className: p + '-error-title' }, (this.props.title || fallbackTitle) + ' 面板渲染出错'),
        h('div', { className: p + '-hint' }, '错误已隔离，不会影响 DSH 其他设置页。'),
        h('div', { className: p + '-error-detail' }, detail),
        h('div', { className: p + '-row' },
          h('button', { type: 'button', className: p + '-btn', onClick: () => this.setState({ hasError: false, error: null }) }, '重试渲染')));
    }
  }

  function SwitchControl(props) {
    return h('button', {
      type: 'button', role: 'switch', 'aria-checked': props.checked ? 'true' : 'false',
      className: p + '-switch' + (props.checked ? ' ' + p + '-switch-on' : ''),
      disabled: Boolean(props.disabled),
      onClick: () => !props.disabled && props.onChange(!props.checked),
    }, h('span'));
  }

  function StickySaveBar(props) {
    const count = Number(props && props.dirtyCount) || 0;
    if (count <= 0) return null;
    const saving = Boolean(props.saving);
    return h('div', { className: p + '-sticky-bar', 'data-section': 'sticky-save-bar' },
      h('div', { className: p + '-sticky-info' },
        h('span', { className: p + '-badge ' + p + '-badge-accent' }, count + ' 项未保存'),
        props.note ? h('span', { className: p + '-hint' }, String(props.note)) : null),
      h('div', { className: p + '-sticky-actions' },
        h('button', { type: 'button', className: p + '-btn ' + p + '-btn-primary', disabled: saving || Boolean(props.disabled), onClick: props.onSave },
          saving ? (props.savingLabel || '保存中...') : (props.saveLabel || '立即保存')),
        h('button', { type: 'button', className: p + '-btn', disabled: saving, onClick: props.onDiscard }, props.discardLabel || '放弃修改')));
  }

  return { prefix: p, baseCss, injectStyle, apiRequest, apiGet, apiPost, apiDelete, ErrorBoundary, SwitchControl, StickySaveBar };
}
