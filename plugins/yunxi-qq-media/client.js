/**
 * yunxi-qq-media — browser settings console (zero-build ModuleLoader bundle).
 * Registers "设置 → QQ 富媒体" via DSHTavern `settings.section` slot.
 * Communicates strictly over same-origin `/api/yunxi-qq-media/*` routes.
 * Secrets are managed exclusively via `/api/yunxi-qq-media/credential` (DSH credentials store)
 * and NEVER written into overrides.
 */
window.__ModuleLoader__.load({
  id: 'yunxi-qq-media',
  factory: (require) => {
    const module = { exports: {} };
    const exports = module.exports;
    Object.defineProperty(exports, Symbol.toStringTag, { value: 'Module' });

    const React = require('react');
    const h = React.createElement;
    const { useState, useEffect, useCallback } = React;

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

    const PLUGIN_ID = 'yunxi-qq-media';
    const API_BASE = '/api/yunxi-qq-media';

    const MEDIA_ALLOWED_KEYS = [
      'ttsBackend', 'fishApiKeyEnv', 'fishModel', 'fishDefaultVoiceId', 'fishVoices',
      'fishFormat', 'autoNormalizeVolume', 'targetLoudnessDb', 'fishProxyUrl',
      'fishTimeoutMs', 'fishMaxRetries',
      'localTtsDefaultInstructions', 'localTtsTimeoutMs',
      'enableReminderDebounce', 'reminderCooldownTurns', 'reminderRefreshTurns',
      'imageRatePrivateUnlimited', 'imageRateGroupGapSec', 'imageRateGroupMaxPerHour',
      'maxTtsCacheFiles', 'maxGeneratedImages',
      'maxPrivateTtsCacheFiles', 'maxGroupTtsCacheFiles',
      'maxPrivateGeneratedImages', 'maxGroupGeneratedImages',
    ];
    const ALLOWED_KEY_SET = new Set(MEDIA_ALLOWED_KEYS);
    const ENV_NAME_RE = /^FISH_[A-Z0-9_]+$/;

    const BOOL_KEYS = new Set([
      'autoNormalizeVolume',
      'enableReminderDebounce',
      'imageRatePrivateUnlimited',
    ]);

    const NUM_KEYS = new Set([
      'targetLoudnessDb',
      'fishTimeoutMs',
      'fishMaxRetries',
      'localTtsTimeoutMs',
      'reminderCooldownTurns',
      'reminderRefreshTurns',
      'imageRateGroupGapSec',
      'imageRateGroupMaxPerHour',
      'maxTtsCacheFiles',
      'maxGeneratedImages',
      'maxPrivateTtsCacheFiles',
      'maxGroupTtsCacheFiles',
      'maxPrivateGeneratedImages',
      'maxGroupGeneratedImages',
    ]);

    const MEDIA_TABS = [
      { id: 'overview', label: '总览与体检' },
      { id: 'tts', label: '语音与音色' },
      { id: 'stickers', label: '表情包库' },
      { id: 'limits', label: '限流与缓存' },
    ];

    const UI = createUiPrimitives({
      React,
      prefix: 'yqm',
      styleId: PLUGIN_ID,
      pluginId: PLUGIN_ID,
      apiBase: API_BASE,
      defaultTitle: 'QQ 富媒体',
    });
    const {
      injectStyle,
      apiGet,
      apiPost,
      ErrorBoundary,
      SwitchControl,
      StickySaveBar,
    } = UI;

    function normalizeVoices(list) {
      if (!Array.isArray(list)) return [];
      return list.map((v) => {
        const item = v && typeof v === 'object' ? v : {};
        const vol = Number(item.volumeDb);
        return {
          name: String(item.name || ''),
          referenceId: String(item.referenceId || item.id || ''),
          style: String(item.style || item.description || ''),
          volumeDb: Number.isFinite(vol) ? vol : 0,
        };
      });
    }

    function formatTime(value) {
      if (!value) return '—';
      const d = typeof value === 'number' ? new Date(value) : new Date(String(value));
      if (Number.isNaN(d.getTime())) return String(value);
      return d.toLocaleString();
    }

    function computeDirtyState(draft, effective, voicesDraft) {
      const eff = effective && typeof effective === 'object' ? effective : {};
      const scalarKeys = [];
      const rawKeys = Object.keys(draft || {});
      for (let i = 0; i < rawKeys.length; i += 1) {
        const k = rawKeys[i];
        if (!ALLOWED_KEY_SET.has(k) || k === 'fishVoices') continue;
        const raw = draft[k];
        const base = eff[k];
        if (BOOL_KEYS.has(k)) {
          if (Boolean(raw) !== Boolean(base)) scalarKeys.push(k);
        } else if (NUM_KEYS.has(k)) {
          const nextStr = String(raw == null ? '' : raw).trim();
          const baseStr = String(base == null ? '' : base).trim();
          if (nextStr !== baseStr) scalarKeys.push(k);
        } else {
          const nextStr = String(raw == null ? '' : raw);
          const baseStr = String(base == null ? '' : base);
          if (nextStr !== baseStr) scalarKeys.push(k);
        }
      }
      let voicesDirty = false;
      if (voicesDraft !== null) {
        const baseNorm = JSON.stringify(normalizeVoices(eff.fishVoices));
        const nextNorm = JSON.stringify(normalizeVoices(voicesDraft));
        voicesDirty = nextNorm !== baseNorm;
      }
      return {
        scalarKeys,
        voicesDirty,
        dirtyCount: scalarKeys.length + (voicesDirty ? 1 : 0),
      };
    }

    const MEDIA_EXTRA_CSS = [
      '.yqm-voice-card{border:1px solid var(--yqm-border-subtle);border-radius:10px;padding:11px 13px;background:color-mix(in srgb,var(--yqm-input) 68%,transparent);display:flex;flex-direction:column;gap:8px;transition:border-color .16s ease,box-shadow .16s ease,background .16s ease}',
      '.yqm-voice-card:hover{border-color:var(--yqm-border)}',
      '.yqm-voice-card-default{border-color:var(--yqm-accent-border);background:color-mix(in srgb,var(--yqm-accent) 6%,var(--yqm-input));box-shadow:0 0 0 1px var(--yqm-accent-soft)}',
      '.yqm-sticker-scroll{max-height:300px;overflow-y:auto;display:flex;flex-direction:column;gap:8px;padding-right:4px;scrollbar-width:thin;scrollbar-color:var(--dsw-alias-scrollbar-bg-l2,rgba(128,128,128,.3)) transparent}',
      '.yqm-tag{font-size:11px;font-weight:500;padding:2px 8px;border-radius:999px;border:1px solid var(--yqm-border-subtle);background:color-mix(in srgb,var(--yqm-bg) 85%,transparent);color:var(--yqm-muted)}',
      '.yqm-close-btn{border:0;border-radius:6px;background:transparent;color:inherit;cursor:pointer;font:inherit;font-size:14px;line-height:1;padding:2px 6px;opacity:.7;transition:opacity .15s ease,background .15s ease}',
      '.yqm-close-btn:hover{opacity:1;background:var(--yqm-hover)}',
    ].join('');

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

    function StickersTab(props) {
      const stickersData = props.stickersData || null;
      const stickerQuery = props.stickerQuery || '';
      const stickerFilter = props.stickerFilter || 'all';
      const busyKey = props.busyKey || '';

      const allStickers = Array.isArray(stickersData && stickersData.stickers) ? stickersData.stickers : [];
      const missingCount = Number((stickersData && stickersData.missing) || 0);
      const healableCount = Number((stickersData && stickersData.healable) || 0);
      const hasIssues = missingCount > 0 || healableCount > 0;
      const abnormalStickers = allStickers.filter((st) => !st.exists || Boolean(st.needsHeal));
      const visibleStickers = stickerFilter === 'abnormal' ? abnormalStickers : allStickers;

      return h('div', { className: 'yqm-list', 'data-tab-panel': 'stickers' },
        h('div', { className: 'yqm-card', 'data-section': 'stickers' },
          h('div', { className: 'yqm-card-head' },
            h('div', { className: 'yqm-title' },
              h('span', null, '表情包库概览与跨盘自愈'),
              hasIssues
                ? h('span', { className: 'yqm-badge yqm-badge-warn' },
                    '存在缺失/待修复（缺失 ' + missingCount + ' · 可自愈 ' + healableCount + '）')
                : h('span', { className: 'yqm-badge yqm-badge-ok' }, '路径完整')),
            h('button', {
              type: 'button',
              'data-action': 'stickers-heal',
              className: hasIssues ? 'yqm-btn yqm-btn-sm yqm-btn-primary' : 'yqm-btn yqm-btn-sm',
              disabled: busyKey === 'stickers-heal',
              onClick: props.onHealStickers,
            }, busyKey === 'stickers-heal' ? '自愈中...' : '一键自愈 (healHashStickers)')),

          h('div', { className: 'yqm-grid4' },
            h('div', { className: 'yqm-kv' },
              h('span', { className: 'yqm-kv-k' }, '收藏总数'),
              h('span', { className: 'yqm-kv-v' }, String((stickersData && stickersData.total) || 0))),
            h('div', { className: 'yqm-kv' },
              h('span', { className: 'yqm-kv-k' }, '文件存在'),
              h('span', { className: 'yqm-kv-v' }, String((stickersData && stickersData.existing) || 0))),
            h('div', { className: 'yqm-kv' },
              h('span', { className: 'yqm-kv-k' }, '缺失/损坏路径'),
              h('span', { className: 'yqm-kv-v' }, String(missingCount))),
            h('div', { className: 'yqm-kv' },
              h('span', { className: 'yqm-kv-k' }, '可自愈项'),
              h('span', { className: 'yqm-kv-v' }, String(healableCount)))),

          stickersData && stickersData.facesDir
            ? h('p', { className: 'yqm-hint yqm-mono' }, '表情包目录：' + stickersData.facesDir)
            : null,

          h('form', { className: 'yqm-row', onSubmit: props.onSearchStickers },
            h('input', {
              className: 'yqm-input yqm-grow',
              type: 'text',
              placeholder: '按名称或标签筛选已收藏表情包...',
              value: stickerQuery,
              onChange: (e) => props.onStickerQueryChange(e.target.value),
            }),
            h('button', {
              type: 'submit',
              className: 'yqm-btn yqm-btn-sm',
              disabled: busyKey === 'stickers-search',
            }, busyKey === 'stickers-search' ? '筛选中...' : '筛选')),

          h('div', { className: 'yqm-tabs', 'data-section': 'sticker-filter-pills' },
            h('button', {
              type: 'button',
              'data-sticker-filter': 'all',
              className: 'yqm-tab' + (stickerFilter === 'all' ? ' yqm-tab-active' : ''),
              onClick: () => props.onStickerFilterChange('all'),
            }, '全部 (' + allStickers.length + ')'),
            h('button', {
              type: 'button',
              'data-sticker-filter': 'abnormal',
              className: 'yqm-tab' + (stickerFilter === 'abnormal' ? ' yqm-tab-active' : ''),
              onClick: () => props.onStickerFilterChange('abnormal'),
            }, '仅看异常 (' + abnormalStickers.length + ')')),

          visibleStickers.length === 0
            ? h('p', { className: 'yqm-hint' },
                stickerFilter === 'abnormal'
                  ? '当前无路径缺失或待自愈的异常表情包。'
                  : '当前没有匹配的表情包条目。')
            : h('div', { className: 'yqm-sticker-scroll' },
                visibleStickers.map((st, idx) => h('div', { key: (st.filename || st.name || '') + '-' + idx, className: 'yqm-item', 'data-sticker-item': st.name || st.filename || String(idx) },
                  h('div', { className: 'yqm-card-head' },
                    h('div', { className: 'yqm-row' },
                      h('strong', null, st.name || st.filename || '未命名'),
                      st.exists
                        ? h('span', { className: 'yqm-badge yqm-badge-ok' }, '可用')
                        : h('span', { className: 'yqm-badge yqm-badge-err' }, '路径缺失'),
                      st.needsHeal
                        ? h('span', { className: 'yqm-badge yqm-badge-warn' }, '待自愈')
                        : null),
                    st.at ? h('span', { className: 'yqm-hint' }, formatTime(st.at)) : null),
                  st.summary ? h('div', { className: 'yqm-hint' }, String(st.summary)) : null,
                  Array.isArray(st.tags) && st.tags.length > 0
                    ? h('div', { className: 'yqm-row' },
                        st.tags.map((tg, tIdx) => h('span', { key: String(tIdx), className: 'yqm-tag' }, String(tg))))
                    : null,
                  h('span', { className: 'yqm-hint yqm-mono' }, String(st.filename || st.path || '')))))));
    }

    function LimitsDebounceTab(props) {
      const getVal = props.getVal;
      const setVal = props.setVal;

      return h('div', { className: 'yqm-list', 'data-tab-panel': 'limits' },
        h('div', { className: 'yqm-card', 'data-section': 'rate-limits' },
          h('div', { className: 'yqm-title' }, '发图限流策略'),
          h('div', { className: 'yqm-toggle-row' },
            h('div', { className: 'yqm-grow' },
              h('div', { className: 'yqm-label' }, '私聊发图与表情包不限速 (imageRatePrivateUnlimited)'),
              h('div', { className: 'yqm-hint' }, '开启后私聊不受群发图间隔与小时配额限制')),
            h(SwitchControl, {
              checked: Boolean(getVal('imageRatePrivateUnlimited', true)),
              onChange: (next) => setVal('imageRatePrivateUnlimited', next),
            })),
          h('div', { className: 'yqm-grid2' },
            h('label', { className: 'yqm-field' },
              h('span', { className: 'yqm-label' }, '群发图最小间隔秒数 (imageRateGroupGapSec)'),
              h('input', {
                className: 'yqm-input',
                type: 'number',
                min: '0',
                value: String(getVal('imageRateGroupGapSec', 30)),
                onChange: (e) => setVal('imageRateGroupGapSec', e.target.value),
              })),
            h('label', { className: 'yqm-field' },
              h('span', { className: 'yqm-label' }, '群每小时发图上限 (imageRateGroupMaxPerHour)'),
              h('input', {
                className: 'yqm-input',
                type: 'number',
                min: '0',
                value: String(getVal('imageRateGroupMaxPerHour', 10)),
                onChange: (e) => setVal('imageRateGroupMaxPerHour', e.target.value),
              })))),

        h('div', { className: 'yqm-card', 'data-section': 'cache-quotas' },
          h('div', { className: 'yqm-title' }, '分会话语音与生图缓存配额'),
          h('p', { className: 'yqm-hint' }, '按私聊/群聊会话子目录独立 LRU 裁剪，避免单一活跃群挤占私聊缓存。'),
          h('div', { className: 'yqm-grid2' },
            h('label', { className: 'yqm-field' },
              h('span', { className: 'yqm-label' }, '私聊语音缓存上限 (maxPrivateTtsCacheFiles)'),
              h('input', {
                className: 'yqm-input',
                type: 'number',
                min: '5',
                max: '500',
                value: String(getVal('maxPrivateTtsCacheFiles', 30)),
                onChange: (e) => setVal('maxPrivateTtsCacheFiles', e.target.value),
              })),
            h('label', { className: 'yqm-field' },
              h('span', { className: 'yqm-label' }, '群聊语音缓存上限 (maxGroupTtsCacheFiles)'),
              h('input', {
                className: 'yqm-input',
                type: 'number',
                min: '5',
                max: '500',
                value: String(getVal('maxGroupTtsCacheFiles', 15)),
                onChange: (e) => setVal('maxGroupTtsCacheFiles', e.target.value),
              }))),
          h('div', { className: 'yqm-grid2' },
            h('label', { className: 'yqm-field' },
              h('span', { className: 'yqm-label' }, '私聊生图归档上限 (maxPrivateGeneratedImages)'),
              h('input', {
                className: 'yqm-input',
                type: 'number',
                min: '5',
                max: '500',
                value: String(getVal('maxPrivateGeneratedImages', 30)),
                onChange: (e) => setVal('maxPrivateGeneratedImages', e.target.value),
              })),
            h('label', { className: 'yqm-field' },
              h('span', { className: 'yqm-label' }, '群聊生图归档上限 (maxGroupGeneratedImages)'),
              h('input', {
                className: 'yqm-input',
                type: 'number',
                min: '5',
                max: '500',
                value: String(getVal('maxGroupGeneratedImages', 15)),
                onChange: (e) => setVal('maxGroupGeneratedImages', e.target.value),
              }))),
          h('details', { className: 'yqm-details', 'data-section': 'legacy-shared-quotas' },
            h('summary', null, '高级：旧兜底 _shared 目录配额（兼容独立/未路由会话）'),
            h('div', { className: 'yqm-grid2', style: { paddingTop: '8px' } },
              h('label', { className: 'yqm-field' },
                h('span', { className: 'yqm-label' }, '语音 _shared 兜底上限 (maxTtsCacheFiles)'),
                h('input', {
                  className: 'yqm-input',
                  type: 'number',
                  min: '0',
                  max: '5000',
                  value: String(getVal('maxTtsCacheFiles', 80)),
                  onChange: (e) => setVal('maxTtsCacheFiles', e.target.value),
                })),
              h('label', { className: 'yqm-field' },
                h('span', { className: 'yqm-label' }, '生图 _shared 兜底上限 (maxGeneratedImages)'),
                h('input', {
                  className: 'yqm-input',
                  type: 'number',
                  min: '0',
                  max: '5000',
                  value: String(getVal('maxGeneratedImages', 100)),
                  onChange: (e) => setVal('maxGeneratedImages', e.target.value),
                }))))),

        h('div', { className: 'yqm-card', 'data-section': 'reminder-debounce' },
          h('div', { className: 'yqm-title' }, '<system-reminder> 防抖门卫'),
          h('div', { className: 'yqm-toggle-row' },
            h('div', { className: 'yqm-grow' },
              h('div', { className: 'yqm-label' }, '<system-reminder> 防抖门卫 (enableReminderDebounce)'),
              h('div', { className: 'yqm-hint' }, '动态记忆完整快照 + 冷却节流，无变化或冷却期内跳过重复注入，保护 Prompt 缓存命中率')),
            h(SwitchControl, {
              checked: Boolean(getVal('enableReminderDebounce', true)),
              onChange: (next) => setVal('enableReminderDebounce', next),
            })),
          h('div', { className: 'yqm-grid2' },
            h('label', { className: 'yqm-field' },
              h('span', { className: 'yqm-label' }, '动态记忆刷新冷却轮数（0=每轮有变化即刷新） (reminderCooldownTurns)'),
              h('input', {
                className: 'yqm-input',
                type: 'number',
                min: '0',
                max: '20',
                value: String(getVal('reminderCooldownTurns', 3)),
                onChange: (e) => setVal('reminderCooldownTurns', e.target.value),
              })),
            h('label', { className: 'yqm-field' },
              h('span', { className: 'yqm-label' }, '强刷轮数间隔 (reminderRefreshTurns)'),
              h('input', {
                className: 'yqm-input',
                type: 'number',
                min: '1',
                max: '200',
                value: String(getVal('reminderRefreshTurns', 25)),
                onChange: (e) => setVal('reminderRefreshTurns', e.target.value),
              })))));
    }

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

    exports.name = PLUGIN_ID;
    exports.inject = inject;
    exports.apply = apply;
    return module.exports;
  },
});
