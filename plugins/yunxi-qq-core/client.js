/**
 * yunxi-qq-core — browser settings console (zero-build ModuleLoader bundle).
 * Registers "设置 → QQ 通道" via DSHTavern `settings.section` slot.
 * Communicates strictly over same-origin `/api/yunxi-qq-core/*` routes.
 */
window.__ModuleLoader__.load({
  id: 'yunxi-qq-core',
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

    const PLUGIN_ID = 'yunxi-qq-core';
    const API_BASE = '/api/yunxi-qq-core';

    const CORE_ALLOWED_KEYS = [
      'provider', 'model', 'reasoningEffort',
      'ownerIds', 'ownerLabel', 'requireMention', 'replyToPrivate',
      'privateMode', 'privateAllow', 'groupMode', 'groupAllow',
      'directPrompt', 'groupPrompt',
      'mergeWindowMs', 'groupContextMaxMessages', 'groupContextMaxAgeMinutes',
      'forwardMaxDepth', 'forwardMaxMessages', 'forwardMaxChars',
      'maxTurnMs', 'textChunkLimit', 'splitDelayMs',
      'bubbleSplitEnabled', 'bubbleSplitInGroup', 'bubbleMaxParts', 'bubbleDelayMinMs', 'bubbleDelayMaxMs',
      'maxMessagesPerTurn', 'dedupeWindowMs',
      'showToolResults', 'chatLog',
      'contextGuard', 'contextSwapRatio', 'contextSwapMinTokens', 'contextMemoryKeep',
      'proactiveEnabled', 'proactiveGroupEnabled',
      'proactiveSilentMinMs', 'proactiveSilentMaxMs', 'proactiveBackoffFactor',
      'proactiveMaxConsecutiveUnanswered', 'proactiveMaxPerDay', 'proactiveQuietHours',
      'scheduleMisfireGraceMs', 'scheduleMaxPerPeer', 'scheduleMaxTotal',
      'imageRatePrivateUnlimited', 'imageRateGroupGapSec', 'imageRateGroupMaxPerHour',
      'maxPrivateInboundImages', 'maxGroupInboundImages',
      'debug',
    ];
    const ALLOWED_KEY_SET = new Set(CORE_ALLOWED_KEYS);

    const LIST_KEYS = new Set(['privateAllow', 'groupAllow', 'ownerIds']);
    const BOOL_KEYS = new Set([
      'requireMention', 'replyToPrivate', 'bubbleSplitEnabled', 'bubbleSplitInGroup',
      'showToolResults', 'chatLog',
      'contextGuard', 'proactiveEnabled', 'proactiveGroupEnabled',
      'imageRatePrivateUnlimited', 'debug',
    ]);
    const NUM_KEYS = new Set([
      'mergeWindowMs', 'groupContextMaxMessages', 'groupContextMaxAgeMinutes',
      'forwardMaxDepth', 'forwardMaxMessages', 'forwardMaxChars',
      'maxTurnMs', 'textChunkLimit', 'splitDelayMs',
      'bubbleMaxParts', 'bubbleDelayMinMs', 'bubbleDelayMaxMs',
      'maxMessagesPerTurn', 'dedupeWindowMs',
      'contextSwapRatio', 'contextSwapMinTokens', 'contextMemoryKeep',
      'proactiveSilentMinMs', 'proactiveSilentMaxMs', 'proactiveBackoffFactor',
      'proactiveMaxConsecutiveUnanswered', 'proactiveMaxPerDay',
      'scheduleMisfireGraceMs', 'scheduleMaxPerPeer', 'scheduleMaxTotal',
      'imageRateGroupGapSec', 'imageRateGroupMaxPerHour',
      'maxPrivateInboundImages', 'maxGroupInboundImages',
    ]);

    const CORE_TABS = [
      { id: 'overview', label: '总览与模型' },
      { id: 'schedules', label: '定时任务' },
      { id: 'chat', label: '权限与聊天' },
      { id: 'advanced', label: '主动与高级' },
    ];

    const KNOWN_REASONING_EFFORTS = ['off', 'minimal', 'low', 'medium', 'high', 'xhigh', 'max'];
    const EFFORT_LABELS = {
      '': '跟随默认 / 不指定',
      off: '关闭思考 (off)',
      minimal: '极低 (minimal)',
      low: '低 (low)',
      medium: '中 (medium)',
      high: '高 (high)',
      xhigh: '极高 (xhigh)',
      max: '最高 (max)',
    };

    const DEFAULT_NEW_SCHEDULE = {
      scope: 'private',
      peerId: '',
      label: '',
      kind: 'once',
      mode: 'ai',
      runAt: '',
      delayMinutes: '30',
      intervalMinutes: '60',
      timeOfDay: '09:00',
      daysOfWeek: [1, 2, 3, 4, 5],
      cron: '0 9 * * *',
      prompt: '',
    };

    const WEEKDAY_LABELS = [
      { day: 0, label: '周日' },
      { day: 1, label: '周一' },
      { day: 2, label: '周二' },
      { day: 3, label: '周三' },
      { day: 4, label: '周四' },
      { day: 5, label: '周五' },
      { day: 6, label: '周六' },
    ];

    function toIdList(raw) {
      return String(raw == null ? '' : raw)
        .split(/[,，\s]+/)
        .map((s) => s.trim())
        .filter(Boolean);
    }

    function fromIdList(arr) {
      return Array.isArray(arr) ? arr.join(', ') : '';
    }

    function formatTime(value) {
      if (!value) return '—';
      const d = typeof value === 'number' ? new Date(value) : new Date(String(value));
      if (Number.isNaN(d.getTime())) return String(value);
      return d.toLocaleString();
    }

    function formatDuration(ms) {
      const n = Number(ms);
      if (!Number.isFinite(n) || n <= 0) return '0s';
      const sec = Math.floor(n / 1000);
      const days = Math.floor(sec / 86400);
      const hrs = Math.floor((sec % 86400) / 3600);
      const mins = Math.floor((sec % 3600) / 60);
      const rem = sec % 60;
      const parts = [];
      if (days) parts.push(days + 'd');
      if (hrs) parts.push(hrs + 'h');
      if (mins) parts.push(mins + 'm');
      if (!parts.length || rem) parts.push(rem + 's');
      return parts.join(' ');
    }

    function effortLabel(val) {
      const key = String(val == null ? '' : val).trim();
      return Object.prototype.hasOwnProperty.call(EFFORT_LABELS, key) ? EFFORT_LABELS[key] : key;
    }

    function formatModelSummary(provider, model, reasoningEffort) {
      const p = String(provider || '').trim();
      const m = String(model || '').trim();
      const e = String(reasoningEffort || '').trim();
      const base = p && m ? (p + ' / ' + m) : '跟随 DSH 全局默认';
      return e ? (base + ' · ' + e) : base;
    }

    function pickBestEffortForModel(modelObj, currentEffort) {
      const cur = String(currentEffort || '').trim();
      if (!modelObj || !Array.isArray(modelObj.reasoningEfforts)) return cur;
      const supported = modelObj.reasoningEfforts;
      if (supported.length === 0) return '';
      if (!cur || supported.includes(cur)) return cur;
      if (modelObj.defaultReasoningEffort && supported.includes(modelObj.defaultReasoningEffort)) {
        return modelObj.defaultReasoningEffort;
      }
      if (supported.includes('medium')) return 'medium';
      if (supported.includes('low')) return 'low';
      return supported[0] || '';
    }

    function scopeLabel(scope) {
      return scope === 'group' ? '群聊' : '私聊';
    }

    function scheduleKindLabel(kind) {
      if (kind === 'once') return '一次性';
      if (kind === 'interval') return '间隔周期';
      if (kind === 'daily') return '每日';
      if (kind === 'weekly') return '每周';
      if (kind === 'cron') return 'Cron';
      return String(kind || 'once');
    }

    function scheduleStatusBadge(status) {
      if (status === 'active') return { cls: 'yqc-badge yqc-badge-ok', text: '运行中' };
      if (status === 'completed') return { cls: 'yqc-badge yqc-badge-accent', text: '已完成' };
      if (status === 'expired') return { cls: 'yqc-badge yqc-badge-warn', text: '已过期 (Misfire)' };
      if (status === 'cancelled') return { cls: 'yqc-badge', text: '已取消' };
      return { cls: 'yqc-badge', text: String(status || '未知') };
    }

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

    function ChatRulesTab(props) {
      const { fields, overridesFile } = props;
      const { renderText, renderList, renderToggle, renderModeSelect } = fields;

      return h('div', { className: 'yqc-list', 'data-tab-panel': 'chat' },
        h('div', { className: 'yqc-card', 'data-section': 'permissions' },
          h('div', { className: 'yqc-card-head' },
            h('div', { className: 'yqc-title' }, h('span', null, '白名单与权限')),
            overridesFile ? h('span', { className: 'yqc-hint yqc-mono' }, overridesFile) : null),
          h('p', { className: 'yqc-hint' },
            '仅暴露热调参白名单字段，严禁写入 Token、WS 地址、本机路径或预设等冷架构参数。'),
          h('div', { className: 'yqc-grid2' },
            renderModeSelect('privateMode', '私聊接入模式'),
            renderList('privateAllow', '私聊白名单 (privateAllow)', { hint: '改动后需 capture + deploy 同步记忆硬墙' })),
          h('div', { className: 'yqc-grid2' },
            renderModeSelect('groupMode', '群聊接入模式'),
            renderList('groupAllow', '群聊白名单 (groupAllow)', { hint: '改动后需 capture + deploy 同步记忆硬墙' })),
          h('div', { className: 'yqc-grid2' },
            renderList('ownerIds', '主人 QQ 列表 (ownerIds)', { hint: '群内斜杠命令与定时管理仅限主人' }),
            renderText('ownerLabel', '群内主人称呼', { placeholder: '主人' })),
          renderToggle('requireMention', '群聊需 @ 或引用才触发 (requireMention)', '关闭则监听白名单群所有消息', true),
          renderToggle('replyToPrivate', '启用私聊自动回复 (replyToPrivate)', '关闭后将不再回复任何私聊消息', true)),

        h('div', { className: 'yqc-card', 'data-section': 'merge-buffer' },
          h('div', { className: 'yqc-title' }, h('span', null, '连发合并与群聊背景缓冲')),
          h('div', { className: 'yqc-grid3' },
            renderText('mergeWindowMs', '连发合并窗口 (ms)', { type: 'number', min: '0', fallback: 5000 }),
            renderText('groupContextMaxMessages', '群背景缓存最大条数', { type: 'number', min: '0', fallback: 15 }),
            renderText('groupContextMaxAgeMinutes', '群背景最长保留 (分钟)', { type: 'number', min: '1', fallback: 30 }))),

        h('div', { className: 'yqc-card', 'data-section': 'bubble-split' },
          h('div', { className: 'yqc-title' }, h('span', null, '拟人分条与气泡节奏')),
          renderToggle('bubbleSplitEnabled', '启用拟人分条发送 (bubbleSplitEnabled)', '仅按显式分隔符 ||| 拆分气泡；关闭时自动剥离非代码区 |||，绝不裸露给用户', true),
          renderToggle('bubbleSplitInGroup', '允许群聊拟人分条 (bubbleSplitInGroup)', '默认关闭以防群内刷屏；关闭时群聊自动剥离 ||| 并合为单条发送', false),
          h('div', { className: 'yqc-grid3' },
            renderText('bubbleMaxParts', '单次最大气泡数 (1~6)', { type: 'number', min: '1', max: '6', fallback: 3, hint: '超限部分合并进末条，绝不丢字' }),
            renderText('bubbleDelayMinMs', '气泡随机延迟下限 (ms)', { type: 'number', min: '0', max: '5000', fallback: 400 }),
            renderText('bubbleDelayMaxMs', '气泡随机延迟上限 (ms)', { type: 'number', min: '0', max: '8000', fallback: 1100 }))));
    }

    function ProactiveAdvancedTab(props) {
      const { fields } = props;
      const { renderText, renderToggle, renderTextarea } = fields;

      return h('div', { className: 'yqc-list', 'data-tab-panel': 'advanced' },
        h('div', { className: 'yqc-card', 'data-section': 'proactive' },
          h('div', { className: 'yqc-title' }, h('span', null, '冷场主动开口（自适应退避）')),
          renderToggle('proactiveEnabled', '启用私聊冷场主动开口 (proactiveEnabled)', '按退避策略随机抖动，连续未回自动暂停', true),
          renderToggle('proactiveGroupEnabled', '允许群聊主动开口 (proactiveGroupEnabled)', '默认关闭以避免群内刷屏', false),
          h('div', { className: 'yqc-grid3' },
            renderText('proactiveSilentMinMs', '首次冷场最短 (ms)', { type: 'number', min: '60000', fallback: 1800000 }),
            renderText('proactiveSilentMaxMs', '首次冷场最长 (ms)', { type: 'number', min: '60000', fallback: 3000000 }),
            renderText('proactiveBackoffFactor', '退避倍增系数', { type: 'number', step: '0.1', min: '1', fallback: 1.8 })),
          h('div', { className: 'yqc-grid3' },
            renderText('proactiveMaxConsecutiveUnanswered', '连续未回暂停次数', { type: 'number', min: '1', fallback: 2 }),
            renderText('proactiveMaxPerDay', '每日主动上限', { type: 'number', min: '0', fallback: 5 }),
            renderText('proactiveQuietHours', '静默时段 (HH:mm-HH:mm)', { mono: true, placeholder: '23:00-08:00', fallback: '23:00-08:00' }))),

        h('div', { className: 'yqc-card', 'data-section': 'context-guard' },
          h('div', { className: 'yqc-title' }, h('span', null, '上下文守卫与平滑交接')),
          renderToggle('contextGuard', '启用高 Token 自动交接 (contextGuard)', '超过阈值时平滑开启新会话并注入交接摘要', true),
          h('div', { className: 'yqc-grid3' },
            renderText('contextSwapRatio', '窗口触发比例 (0~1)', { type: 'number', step: '0.01', min: '0.05', max: '0.95', fallback: 0.15 }),
            renderText('contextSwapMinTokens', '最小触发 Token 数', { type: 'number', min: '1000', fallback: 150000 }),
            renderText('contextMemoryKeep', '交接保留轮数', { type: 'number', min: '1', fallback: 30 }))),

        h('div', { className: 'yqc-card', 'data-section': 'image-cache' },
          h('div', { className: 'yqc-title' }, h('span', null, '发图速率与入站图片缓存配额')),
          renderToggle('imageRatePrivateUnlimited', '私聊发图不限速 (imageRatePrivateUnlimited)', '开启后私聊发图和表情包不受群限流影响', true),
          h('div', { className: 'yqc-grid2' },
            renderText('imageRateGroupGapSec', '群聊发图最小间隔 (秒)', { type: 'number', min: '0', fallback: 30 }),
            renderText('imageRateGroupMaxPerHour', '群聊每小时发图上限', { type: 'number', min: '0', fallback: 10 })),
          h('div', { className: 'yqc-grid2' },
            renderText('maxPrivateInboundImages', '私聊入站图片缓存上限 (10~2000)', { type: 'number', min: '10', max: '2000', fallback: 200, hint: '按私聊会话目录独立 LRU 保留' }),
            renderText('maxGroupInboundImages', '群聊入站图片缓存上限 (10~2000)', { type: 'number', min: '10', max: '2000', fallback: 80, hint: '按群聊会话目录独立 LRU 保留' }))),

        h('div', { className: 'yqc-card', 'data-section': 'advanced-tuning' },
          h('div', { className: 'yqc-title' }, h('span', null, '低频高级热调参数')),
          h('details', { className: 'yqc-details' },
            h('summary', null, '补充提示词（私聊 / 群聊）'),
            h('div', { className: 'yqc-list', style: { paddingTop: '8px' } },
              renderTextarea('directPrompt', '私聊补充提示词 (directPrompt)'),
              renderTextarea('groupPrompt', '群聊补充提示词 (groupPrompt)'))),
          h('details', { className: 'yqc-details' },
            h('summary', null, '合并转发上限与出站切分保护'),
            h('div', { className: 'yqc-list', style: { paddingTop: '8px' } },
              h('div', { className: 'yqc-grid3' },
                renderText('forwardMaxDepth', '合并转发最大嵌套层数', { type: 'number', min: '1', max: '5', fallback: 2 }),
                renderText('forwardMaxMessages', '合并转发最大条数', { type: 'number', min: '1', fallback: 25 }),
                renderText('forwardMaxChars', '合并转发最大字数', { type: 'number', min: '200', fallback: 4000 })),
              h('div', { className: 'yqc-grid3' },
                renderText('maxTurnMs', '单轮最大耗时 (ms)', { type: 'number', min: '10000', fallback: 600000 }),
                renderText('textChunkLimit', '单条最大字数', { type: 'number', min: '100', fallback: 1500 }),
                renderText('splitDelayMs', '分段发送间隔 (ms)', { type: 'number', min: '0', fallback: 400 })),
              h('div', { className: 'yqc-grid2' },
                renderText('maxMessagesPerTurn', '单轮最大消息条数', { type: 'number', min: '1', fallback: 6 }),
                renderText('dedupeWindowMs', '重复消息去重窗口 (ms)', { type: 'number', min: '0', fallback: 5000 })))),
          h('details', { className: 'yqc-details' },
            h('summary', null, '定时配额、聊天落盘与调试日志'),
            h('div', { className: 'yqc-list', style: { paddingTop: '8px' } },
              h('div', { className: 'yqc-grid3' },
                renderText('scheduleMisfireGraceMs', '定时 Misfire 宽限 (ms)', { type: 'number', min: '0', fallback: 600000 }),
                renderText('scheduleMaxPerPeer', '单会话最大定时数', { type: 'number', min: '1', fallback: 10 }),
                renderText('scheduleMaxTotal', '全局最大定时数', { type: 'number', min: '1', fallback: 50 })),
              renderToggle('showToolResults', '在调试中输出工具结果 (showToolResults)', '', false),
              renderToggle('chatLog', '落盘聊天记录 Markdown (chatLog)', '按日期写入 workspace/<peer>/聊天记录/', true),
              renderToggle('debug', '启用详细调试日志 (debug)', '', false)))));
    }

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

    exports.name = PLUGIN_ID;
    exports.inject = inject;
    exports.apply = apply;
    return module.exports;
  },
});
