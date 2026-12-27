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
    '@keyframes ' + p + '-pulse{0%,100%{opacity:1;transform:scale(1)}50%{opacity:.72;transform:scale(.92)}}',
    '.' + p + '-root{width:100%;max-width:840px;display:flex;flex-direction:column;gap:14px;padding:4px 0 24px;font-family:var(--dsw-font-family,inherit);font-size:13px;line-height:1.58;color:var(--dsw-alias-label-primary);--' + p + '-accent:var(--dsw-alias-brand-primary,var(--dsw-alias-state-business-primary,#4f6ef7));--' + p + '-accent-soft:color-mix(in srgb,var(--' + p + '-accent) 12%,transparent);--' + p + '-accent-border:color-mix(in srgb,var(--' + p + '-accent) 34%,transparent);--' + p + '-surface:var(--dsw-alias-bg-elevated,var(--dsw-alias-bg-layer-1,rgba(255,255,255,.04)));--' + p + '-bg:var(--dsw-alias-bg-layer-2,rgba(128,128,128,.055));--' + p + '-input:var(--dsw-alias-bg-layer-3,rgba(128,128,128,.09));--' + p + '-hover:var(--dsw-alias-interactive-bg-hover,rgba(128,128,128,.11));--' + p + '-border:var(--dsw-alias-border-l2,rgba(128,128,128,.2));--' + p + '-border-subtle:var(--dsw-alias-border-l1,rgba(128,128,128,.13));--' + p + '-muted:var(--dsw-alias-label-tertiary,#8b95a5);--' + p + '-ok:var(--dsw-alias-state-success-primary,#10b981);--' + p + '-warn:var(--dsw-alias-state-warn-primary,#d97706);--' + p + '-err:var(--dsw-alias-state-error-primary,#e11d48);--' + p + '-shadow-sm:var(--dsw-shadow-lv1,0 1px 2px rgba(0,0,0,.05),0 2px 8px rgba(0,0,0,.04));--' + p + '-shadow-md:var(--dsw-shadow-lv2,0 8px 24px rgba(0,0,0,.14),0 2px 6px rgba(0,0,0,.06));--' + p + '-ring:0 0 0 3px color-mix(in srgb,var(--' + p + '-accent) 20%,transparent)}.' + p + '-root *{box-sizing:border-box;min-width:0}',
    '.' + p + '-topbar{display:flex;flex-wrap:wrap;align-items:center;justify-content:space-between;gap:10px;padding:12px 16px;border:1px solid var(--' + p + '-border);border-radius:12px;background:linear-gradient(135deg,color-mix(in srgb,var(--' + p + '-accent) 7%,var(--' + p + '-bg)),var(--' + p + '-bg) 65%);box-shadow:var(--' + p + '-shadow-sm)}.' + p + '-topbar-main,.' + p + '-topbar-actions{display:flex;flex-wrap:wrap;align-items:center;gap:8px}.' + p + '-feedback{display:flex;align-items:center;justify-content:space-between;gap:10px}',
    '.' + p + '-nav{display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:4px;padding:4px;border:1px solid var(--' + p + '-border-subtle);border-radius:12px;background:color-mix(in srgb,var(--' + p + '-input) 82%,transparent)}.' + p + '-nav-btn{border:1px solid transparent;background:transparent;color:var(--dsw-alias-label-secondary,inherit);border-radius:9px;padding:7px 10px;min-height:35px;font:inherit;font-size:12px;font-weight:500;cursor:pointer;text-align:center;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;transition:background .18s ease,color .18s ease,border-color .18s ease,box-shadow .18s ease}.' + p + '-nav-btn:hover{color:var(--dsw-alias-label-primary,inherit);background:var(--' + p + '-hover)}.' + p + '-nav-btn-active{border-color:var(--' + p + '-accent-border);background:color-mix(in srgb,var(--' + p + '-accent) 11%,var(--' + p + '-surface));color:var(--' + p + '-accent);font-weight:600;box-shadow:0 2px 8px color-mix(in srgb,var(--' + p + '-accent) 16%,rgba(0,0,0,.09))}.' + p + '-nav-btn-active:hover{color:var(--' + p + '-accent);background:color-mix(in srgb,var(--' + p + '-accent) 14%,var(--' + p + '-surface))}',
    '.' + p + '-sticky-bar{position:sticky;bottom:8px;z-index:20;display:flex;flex-wrap:wrap;align-items:center;justify-content:space-between;gap:10px;padding:11px 16px;border-radius:12px;border:1px solid var(--' + p + '-accent-border);background:color-mix(in srgb,var(--' + p + '-surface) 84%,transparent);backdrop-filter:blur(12px);-webkit-backdrop-filter:blur(12px);box-shadow:var(--' + p + '-shadow-md)}.' + p + '-sticky-info,.' + p + '-sticky-actions{display:flex;flex-wrap:wrap;align-items:center;gap:8px}',
    '.' + p + '-card{border:1px solid var(--' + p + '-border);border-radius:12px;background:var(--' + p + '-bg);padding:14px 16px;display:flex;flex-direction:column;gap:11px;box-shadow:var(--' + p + '-shadow-sm);transition:border-color .18s ease}.' + p + '-card-head{display:flex;flex-wrap:wrap;align-items:center;justify-content:space-between;gap:8px}',
    '.' + p + '-title{font-size:14px;font-weight:600;letter-spacing:-.01em;display:flex;flex-wrap:wrap;align-items:center;gap:8px}.' + p + '-subtitle{font-size:12px;font-weight:600;color:var(--dsw-alias-label-secondary,inherit);margin-top:4px}.' + p + '-hint{font-size:12px;color:var(--' + p + '-muted);margin:0;line-height:1.55}',
    '.' + p + '-row{display:flex;flex-wrap:wrap;align-items:center;gap:8px}.' + p + '-grow{flex:1;min-width:0}.' + p + '-list{display:flex;flex-direction:column;gap:9px}.' + p + '-item{border:1px solid var(--' + p + '-border-subtle);border-radius:10px;padding:11px 13px;background:color-mix(in srgb,var(--' + p + '-input) 68%,transparent);display:flex;flex-direction:column;gap:7px;transition:border-color .16s ease,background .16s ease}.' + p + '-item:hover{border-color:var(--' + p + '-border)}',
    '.' + p + '-grid2{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:10px}.' + p + '-grid3{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:10px}.' + p + '-grid4{display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:8px}@media (max-width:560px){.' + p + '-grid2,.' + p + '-grid3,.' + p + '-grid4{grid-template-columns:1fr}.' + p + '-nav{grid-template-columns:repeat(2,minmax(0,1fr))}}',
    '.' + p + '-field{display:flex;flex-direction:column;gap:5px}.' + p + '-label{font-size:12px;font-weight:500;color:var(--dsw-alias-label-secondary,inherit)}.' + p + '-input,.' + p + '-select,.' + p + '-textarea{width:100%;border:1px solid var(--' + p + '-border);border-radius:8px;background:var(--' + p + '-input);color:inherit;font:inherit;font-size:12px;padding:7px 10px;min-height:35px;transition:border-color .16s ease,box-shadow .16s ease,background .16s ease}.' + p + '-textarea{min-height:70px;resize:vertical;line-height:1.55}.' + p + '-input:hover:not(:disabled),.' + p + '-select:hover:not(:disabled),.' + p + '-textarea:hover:not(:disabled){border-color:color-mix(in srgb,var(--' + p + '-accent) 42%,var(--' + p + '-border))}.' + p + '-input:focus,.' + p + '-select:focus,.' + p + '-textarea:focus{outline:none;border-color:var(--' + p + '-accent);box-shadow:var(--' + p + '-ring)}.' + p + '-mono{font-family:var(--dsw-font-family-mono,ui-monospace,SFMono-Regular,Menlo,Consolas,monospace);font-size:11px}',
    '.' + p + '-btn{border:1px solid var(--' + p + '-border);background:var(--dsw-alias-button-elevated-fill,var(--' + p + '-input));color:inherit;border-radius:8px;padding:6px 13px;min-height:33px;font:inherit;font-size:12px;font-weight:500;cursor:pointer;white-space:nowrap;transition:background .16s ease,border-color .16s ease,box-shadow .16s ease,transform .1s ease}.' + p + '-btn:hover:not(:disabled){border-color:var(--' + p + '-accent-border);background:var(--' + p + '-hover)}.' + p + '-btn:active:not(:disabled){transform:translateY(.5px)}.' + p + '-btn:disabled{opacity:.48;cursor:default}.' + p + '-btn-primary{background:linear-gradient(180deg,color-mix(in srgb,var(--' + p + '-accent) 92%,#fff),var(--' + p + '-accent));border-color:var(--' + p + '-accent);color:var(--dsw-alias-label-primary-foreground,#fff);box-shadow:0 2px 8px color-mix(in srgb,var(--' + p + '-accent) 30%,transparent)}.' + p + '-btn-primary:hover:not(:disabled){border-color:var(--' + p + '-accent);background:linear-gradient(180deg,color-mix(in srgb,var(--' + p + '-accent) 86%,#fff),var(--' + p + '-accent));box-shadow:0 3px 12px color-mix(in srgb,var(--' + p + '-accent) 38%,transparent)}.' + p + '-btn-danger{color:var(--' + p + '-err);border-color:color-mix(in srgb,var(--' + p + '-err) 30%,transparent);background:color-mix(in srgb,var(--' + p + '-err) 7%,transparent)}.' + p + '-btn-danger:hover:not(:disabled){border-color:color-mix(in srgb,var(--' + p + '-err) 50%,transparent);background:var(--dsw-alias-interactive-bg-hover-danger,color-mix(in srgb,var(--' + p + '-err) 14%,transparent))}.' + p + '-btn-sm{padding:4px 10px;min-height:27px;font-size:11px;border-radius:7px}',
    '.' + p + '-dot{width:9px;height:9px;border-radius:50%;background:color-mix(in srgb,var(--' + p + '-muted) 65%,transparent);flex:none;display:inline-block}.' + p + '-dot-on{background:var(--' + p + '-ok);box-shadow:0 0 0 3px color-mix(in srgb,var(--' + p + '-ok) 24%,transparent);animation:' + p + '-pulse 2.4s ease-in-out infinite}.' + p + '-dot-accent{background:var(--' + p + '-accent);box-shadow:0 0 0 3px color-mix(in srgb,var(--' + p + '-accent) 24%,transparent);animation:' + p + '-pulse 2s ease-in-out infinite}',
    '.' + p + '-badge{display:inline-flex;align-items:center;gap:4px;font-size:11px;font-weight:500;padding:2px 9px;border-radius:999px;border:1px solid var(--' + p + '-border-subtle);background:color-mix(in srgb,var(--' + p + '-input) 80%,transparent);color:var(--' + p + '-muted)}.' + p + '-badge-ok{color:var(--' + p + '-ok);border-color:color-mix(in srgb,var(--' + p + '-ok) 32%,transparent);background:color-mix(in srgb,var(--' + p + '-ok) 11%,transparent)}.' + p + '-badge-warn{color:var(--' + p + '-warn);border-color:color-mix(in srgb,var(--' + p + '-warn) 36%,transparent);background:color-mix(in srgb,var(--' + p + '-warn) 11%,transparent)}.' + p + '-badge-err{color:var(--' + p + '-err);border-color:color-mix(in srgb,var(--' + p + '-err) 34%,transparent);background:color-mix(in srgb,var(--' + p + '-err) 11%,transparent)}.' + p + '-badge-accent{color:var(--' + p + '-accent);border-color:var(--' + p + '-accent-border);background:var(--' + p + '-accent-soft)}',
    '.' + p + '-banner{border-radius:11px;padding:11px 14px;border:1px solid var(--' + p + '-border);display:flex;flex-direction:column;gap:6px}.' + p + '-banner-ok{border-color:color-mix(in srgb,var(--' + p + '-ok) 32%,transparent);background:color-mix(in srgb,var(--' + p + '-ok) 8%,transparent)}.' + p + '-banner-warn{border-color:color-mix(in srgb,var(--' + p + '-warn) 40%,transparent);background:color-mix(in srgb,var(--' + p + '-warn) 9%,transparent)}.' + p + '-banner-info{border-color:var(--' + p + '-border);background:var(--' + p + '-bg)}',
    '.' + p + '-kv-grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(150px,1fr));gap:9px}.' + p + '-kv{padding:9px 11px;border-radius:9px;background:color-mix(in srgb,var(--' + p + '-input) 72%,transparent);border:1px solid var(--' + p + '-border-subtle);display:flex;flex-direction:column;gap:3px}.' + p + '-kv-k{font-size:11px;color:var(--' + p + '-muted)}.' + p + '-kv-v{font-size:12px;font-weight:600;word-break:break-all}',
    '.' + p + '-tabs{display:flex;flex-wrap:wrap;gap:6px}.' + p + '-tab{border:1px solid var(--' + p + '-border-subtle);background:transparent;color:var(--dsw-alias-label-secondary,inherit);border-radius:999px;padding:4px 12px;font-size:12px;font-weight:500;cursor:pointer;transition:all .16s ease}.' + p + '-tab:hover{border-color:var(--' + p + '-border);background:var(--' + p + '-hover)}.' + p + '-tab-active{border-color:var(--' + p + '-accent-border);background:var(--' + p + '-accent-soft);color:var(--' + p + '-accent);font-weight:600}',
    '.' + p + '-toggle-row{display:flex;align-items:center;justify-content:space-between;gap:12px;padding:5px 0}.' + p + '-switch{position:relative;width:38px;height:22px;border-radius:999px;border:0;background:color-mix(in srgb,var(--' + p + '-muted) 34%,transparent);cursor:pointer;flex:none;padding:0;transition:background .18s ease,box-shadow .18s ease}.' + p + '-switch-on{background:var(--' + p + '-accent)}.' + p + '-switch span{position:absolute;top:2px;left:2px;width:18px;height:18px;border-radius:50%;background:#fff;box-shadow:0 1px 3px rgba(0,0,0,.28);transition:left .18s cubic-bezier(.4,0,.2,1);display:block}.' + p + '-switch-on span{left:18px}',
    '.' + p + '-msg{font-size:12px;padding:9px 12px;border-radius:10px;border:1px solid var(--' + p + '-border);background:var(--' + p + '-input);word-break:break-word}.' + p + '-msg-ok{color:var(--' + p + '-ok);border-color:color-mix(in srgb,var(--' + p + '-ok) 32%,transparent);background:color-mix(in srgb,var(--' + p + '-ok) 9%,transparent)}.' + p + '-msg-warn{color:var(--' + p + '-warn);border-color:color-mix(in srgb,var(--' + p + '-warn) 36%,transparent);background:color-mix(in srgb,var(--' + p + '-warn) 9%,transparent)}.' + p + '-msg-err{color:var(--' + p + '-err);border-color:color-mix(in srgb,var(--' + p + '-err) 34%,transparent);background:color-mix(in srgb,var(--' + p + '-err) 9%,transparent)}',
    '.' + p + '-details{border-top:1px solid var(--' + p + '-border-subtle);padding-top:9px}.' + p + '-details summary{cursor:pointer;font-size:12px;font-weight:600;color:var(--dsw-alias-label-secondary,inherit);padding:4px 2px;border-radius:6px;transition:color .15s ease}.' + p + '-details summary:hover{color:var(--' + p + '-accent)}',
    '.' + p + '-error-boundary{border:1px solid color-mix(in srgb,var(--' + p + '-err) 40%,transparent);border-radius:12px;padding:15px;background:color-mix(in srgb,var(--' + p + '-err) 8%,transparent);color:var(--dsw-alias-label-primary);display:flex;flex-direction:column;gap:8px}.' + p + '-error-title{font-size:14px;font-weight:600;color:var(--' + p + '-err)}.' + p + '-error-detail{font-size:12px;font-family:var(--dsw-font-family-mono,ui-monospace,SFMono-Regular,Menlo,Consolas,monospace);word-break:break-all}',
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
        h('span', { className: p + '-dot ' + p + '-dot-accent' }),
        h('span', { className: p + '-badge ' + p + '-badge-accent' }, count + ' 项未保存'),
        props.note ? h('span', { className: p + '-hint' }, String(props.note)) : null),
      h('div', { className: p + '-sticky-actions' },
        h('button', { type: 'button', className: p + '-btn ' + p + '-btn-primary', disabled: saving || Boolean(props.disabled), onClick: props.onSave },
          saving ? (props.savingLabel || '保存中...') : (props.saveLabel || '立即保存')),
        h('button', { type: 'button', className: p + '-btn', disabled: saving, onClick: props.onDiscard }, props.discardLabel || '放弃修改')));
  }

  return { prefix: p, baseCss, injectStyle, apiRequest, apiGet, apiPost, apiDelete, ErrorBoundary, SwitchControl, StickySaveBar };
}
