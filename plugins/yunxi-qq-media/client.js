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

    const CSS = [
      '.yqm-root{width:100%;max-width:820px;display:flex;flex-direction:column;gap:14px;padding:2px 0 18px;font-size:13px;line-height:1.55;color:var(--dsw-alias-label-primary);--yqm-accent:var(--dsw-alias-state-business-primary,#3964fe);--yqm-border:var(--dsw-alias-border-l2,rgba(128,128,128,.24));--yqm-bg:var(--dsw-alias-bg-layer-2,rgba(128,128,128,.06));--yqm-input:var(--dsw-alias-bg-layer-3,rgba(128,128,128,.1));--yqm-muted:var(--dsw-alias-label-tertiary,#8b95a5);--yqm-ok:#16a34a;--yqm-warn:#d97706;--yqm-err:var(--dsw-alias-state-error-primary,#dc2626)}',
      '.yqm-root *{box-sizing:border-box;min-width:0}',
      '.yqm-card{border:1px solid var(--yqm-border);border-radius:10px;background:var(--yqm-bg);padding:12px 14px;display:flex;flex-direction:column;gap:10px}',
      '.yqm-card-head{display:flex;flex-wrap:wrap;align-items:center;justify-content:space-between;gap:8px}',
      '.yqm-title{font-size:14px;font-weight:600;display:flex;align-items:center;gap:8px}',
      '.yqm-subtitle{font-size:12px;font-weight:600;color:var(--dsw-alias-label-secondary,inherit);margin-top:4px}',
      '.yqm-hint{font-size:12px;color:var(--yqm-muted);margin:0;line-height:1.5}',
      '.yqm-row{display:flex;flex-wrap:wrap;align-items:center;gap:8px}',
      '.yqm-grow{flex:1;min-width:0}',
      '.yqm-grid2{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:10px}',
      '.yqm-grid3{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:10px}',
      '.yqm-grid4{display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:8px}',
      '@media (max-width:560px){.yqm-grid2,.yqm-grid3,.yqm-grid4{grid-template-columns:1fr}}',
      '.yqm-field{display:flex;flex-direction:column;gap:4px}',
      '.yqm-label{font-size:12px;font-weight:500;color:var(--dsw-alias-label-secondary,inherit)}',
      '.yqm-input,.yqm-select,.yqm-textarea{width:100%;border:1px solid var(--yqm-border);border-radius:7px;background:var(--yqm-input);color:inherit;font:inherit;font-size:12px;padding:7px 9px;min-height:34px}',
      '.yqm-textarea{min-height:66px;resize:vertical;line-height:1.5}',
      '.yqm-input:focus,.yqm-select:focus,.yqm-textarea:focus{outline:none;border-color:var(--yqm-accent)}',
      '.yqm-mono{font-family:ui-monospace,SFMono-Regular,Menlo,Consolas,monospace;font-size:11px}',
      '.yqm-btn{border:1px solid var(--yqm-border);background:var(--yqm-input);color:inherit;border-radius:7px;padding:6px 12px;min-height:32px;font:inherit;font-size:12px;cursor:pointer;white-space:nowrap}',
      '.yqm-btn:hover:not(:disabled){border-color:var(--yqm-accent)}',
      '.yqm-btn:disabled{opacity:.5;cursor:default}',
      '.yqm-btn-primary{background:var(--yqm-accent);border-color:var(--yqm-accent);color:#fff}',
      '.yqm-btn-danger{color:var(--yqm-err);border-color:rgba(220,38,38,.35)}',
      '.yqm-btn-sm{padding:4px 9px;min-height:26px;font-size:11px}',
      '.yqm-badge{display:inline-flex;align-items:center;gap:4px;font-size:11px;font-weight:500;padding:2px 8px;border-radius:999px;border:1px solid var(--yqm-border);background:var(--yqm-input);color:var(--yqm-muted)}',
      '.yqm-badge-ok{color:var(--yqm-ok);border-color:rgba(22,163,74,.38);background:rgba(22,163,74,.1)}',
      '.yqm-badge-warn{color:var(--yqm-warn);border-color:rgba(217,119,6,.42);background:rgba(217,119,6,.1)}',
      '.yqm-badge-err{color:var(--yqm-err);border-color:rgba(220,38,38,.4);background:rgba(220,38,38,.1)}',
      '.yqm-badge-accent{color:var(--yqm-accent);border-color:rgba(57,100,254,.38);background:rgba(57,100,254,.1)}',
      '.yqm-kv{padding:7px 9px;border-radius:7px;background:var(--yqm-input);border:1px solid var(--yqm-border);display:flex;flex-direction:column;gap:2px}',
      '.yqm-kv-k{font-size:11px;color:var(--yqm-muted)}',
      '.yqm-kv-v{font-size:12px;font-weight:500;word-break:break-all}',
      '.yqm-list{display:flex;flex-direction:column;gap:8px}',
      '.yqm-item{border:1px solid var(--yqm-border);border-radius:8px;padding:9px 11px;background:var(--yqm-input);display:flex;flex-direction:column;gap:6px}',
      '.yqm-voice-card{border:1px solid var(--yqm-border);border-radius:8px;padding:9px;background:var(--yqm-input);display:flex;flex-direction:column;gap:7px}',
      '.yqm-voice-card-default{border-color:var(--yqm-accent)}',
      '.yqm-toggle-row{display:flex;align-items:center;justify-content:space-between;gap:10px;padding:4px 0}',
      '.yqm-switch{position:relative;width:36px;height:20px;border-radius:10px;border:0;background:rgba(128,128,128,.35);cursor:pointer;flex:none;padding:0;transition:background .15s}',
      '.yqm-switch-on{background:var(--yqm-accent)}',
      '.yqm-switch span{position:absolute;top:2px;left:2px;width:16px;height:16px;border-radius:50%;background:#fff;transition:left .15s;display:block}',
      '.yqm-switch-on span{left:18px}',
      '.yqm-msg{font-size:12px;padding:8px 10px;border-radius:8px;border:1px solid var(--yqm-border);background:var(--yqm-input);word-break:break-word}',
      '.yqm-msg-ok{color:var(--yqm-ok);border-color:rgba(22,163,74,.38)}',
      '.yqm-msg-warn{color:var(--yqm-warn);border-color:rgba(217,119,6,.42)}',
      '.yqm-msg-err{color:var(--yqm-err);border-color:rgba(220,38,38,.4)}',
      '.yqm-sticker-scroll{max-height:280px;overflow-y:auto;display:flex;flex-direction:column;gap:7px;padding-right:2px}',
      '.yqm-tag{font-size:11px;padding:1px 6px;border-radius:5px;border:1px solid var(--yqm-border);background:var(--yqm-bg);color:var(--yqm-muted)}',
      '.yqm-error-boundary{border:1px solid rgba(220,38,38,.45);border-radius:10px;padding:14px;background:rgba(220,38,38,.08);color:var(--dsw-alias-label-primary);display:flex;flex-direction:column;gap:8px}',
      '.yqm-error-title{font-size:14px;font-weight:600;color:var(--dsw-alias-state-error-primary,#dc2626)}',
      '.yqm-error-detail{font-size:12px;font-family:ui-monospace,SFMono-Regular,Menlo,Consolas,monospace;word-break:break-all}',
    ].join('');

    async function apiRequest(path, options) {
      const opts = Object.assign({ credentials: 'same-origin' }, options || {});
      const res = await fetch(API_BASE + path, opts);
      let data = null;
      const contentType = res.headers && typeof res.headers.get === 'function'
        ? String(res.headers.get('content-type') || '')
        : '';
      if (contentType.includes('application/json')) {
        data = await res.json().catch(() => null);
      } else {
        const text = await res.text().catch(() => '');
        try {
          data = text ? JSON.parse(text) : null;
        } catch {
          data = text ? { error: text.slice(0, 200) } : null;
        }
      }
      if (!res.ok || (data && data.ok === false)) {
        const why = (data && data.error)
          ? String(data.error)
          : res.status === 401
            ? '未登录或无权限'
            : res.status === 403
              ? '请求被安全策略拦截'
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
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body || {}),
    });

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

    class ErrorBoundary extends React.Component {
      constructor(props) {
        super(props);
        this.state = { hasError: false, error: null };
      }

      static getDerivedStateFromError(error) {
        return { hasError: true, error: error || new Error('界面渲染异常') };
      }

      componentDidCatch(error, info) {
        if (typeof console !== 'undefined' && typeof console.error === 'function') {
          console.error('[yunxi-qq-media] UI render error:', error, info);
        }
      }

      render() {
        if (this.state.hasError) {
          const detail = this.state.error && this.state.error.message
            ? String(this.state.error.message)
            : String(this.state.error || '未知错误');
          return h('div', { className: 'yqm-error-boundary', role: 'alert' },
            h('div', { className: 'yqm-error-title' }, (this.props.title || 'QQ 富媒体') + ' 面板渲染出错'),
            h('div', { className: 'yqm-hint' }, '错误已隔离，不会影响 DSH 其他设置页。'),
            h('div', { className: 'yqm-error-detail' }, detail),
            h('div', { className: 'yqm-row' },
              h('button', {
                type: 'button',
                className: 'yqm-btn',
                onClick: () => this.setState({ hasError: false, error: null }),
              }, '重试渲染')));
        }
        return this.props.children;
      }
    }

    function SwitchControl(props) {
      return h('button', {
        type: 'button',
        role: 'switch',
        'aria-checked': props.checked ? 'true' : 'false',
        className: 'yqm-switch' + (props.checked ? ' yqm-switch-on' : ''),
        disabled: Boolean(props.disabled),
        onClick: () => !props.disabled && props.onChange(!props.checked),
      }, h('span'));
    }

    function MediaSettingsPanel() {
      const [loading, setLoading] = useState(true);
      const [overridesData, setOverridesData] = useState(null);
      const [draft, setDraft] = useState({});
      const [voicesDraft, setVoicesDraft] = useState(null);
      const [credential, setCredential] = useState(null);
      const [secretInput, setSecretInput] = useState('');
      const [stickersData, setStickersData] = useState(null);
      const [stickerQuery, setStickerQuery] = useState('');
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
        const next = currentVoices.map((item, idx) => {
          if (idx !== index) return item;
          return Object.assign({}, item, { [field]: val });
        });
        setVoicesDraft(next);
      };

      const addVoice = () => {
        setVoicesDraft(currentVoices.concat([{
          name: '',
          referenceId: '',
          style: '',
          volumeDb: 0,
        }]));
      };

      const removeVoice = (index) => {
        setVoicesDraft(currentVoices.filter((_v, idx) => idx !== index));
      };

      const dirtyScalarKeys = Object.keys(draft).filter((k) => ALLOWED_KEY_SET.has(k));
      const hasUnsaved = dirtyScalarKeys.length > 0 || voicesDraft !== null;

      const handleSaveOverrides = async () => {
        if (!hasUnsaved) {
          setFeedback({ tone: 'ok', text: '没有需要保存的改动。' });
          return;
        }
        const payload = {};
        const boolKeys = new Set([
          'autoNormalizeVolume',
          'enableReminderDebounce',
          'imageRatePrivateUnlimited',
        ]);
        const numKeys = new Set([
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

        for (let i = 0; i < dirtyScalarKeys.length; i += 1) {
          const k = dirtyScalarKeys[i];
          if (k === 'fishVoices') continue;
          const raw = draft[k];
          if (boolKeys.has(k)) {
            payload[k] = Boolean(raw);
          } else if (numKeys.has(k)) {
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

        if (voicesDraft !== null) {
          const cleaned = voicesDraft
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
          payload.fishVoices = cleaned;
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
          setFeedback({
            tone: 'ok',
            text: '已通过 credentials.unset 清除凭据 ' + res.envName + '。',
          });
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

      const defaultVoiceId = String(getVal('fishDefaultVoiceId', ''));
      const stickers = Array.isArray(stickersData && stickersData.stickers) ? stickersData.stickers : [];
      const missingCount = Number((stickersData && stickersData.missing) || 0);
      const healableCount = Number((stickersData && stickersData.healable) || 0);

      return h('div', { className: 'yqm-root', 'data-plugin-view': PLUGIN_ID },
        /* 1. Overview + Feedback Banner */
        h('div', { className: 'yqm-card', 'data-section': 'overview' },
          h('div', { className: 'yqm-card-head' },
            h('div', { className: 'yqm-title' },
              h('span', null, 'QQ 富媒体控制台'),
              readonlyInfo.yunxiQqConnected
                ? h('span', { className: 'yqm-badge yqm-badge-ok' }, 'QQ 通道已联动')
                : h('span', { className: 'yqm-badge' }, 'QQ 通道未连接 / 独立模式')),
            h('div', { className: 'yqm-row' },
              h('button', {
                type: 'button',
                className: 'yqm-btn yqm-btn-sm',
                disabled: busyKey === 'refresh',
                onClick: () => loadAll(false),
              }, busyKey === 'refresh' ? '刷新中...' : '刷新状态'),
              h('button', {
                type: 'button',
                className: 'yqm-btn yqm-btn-sm yqm-btn-primary',
                disabled: busyKey === 'health',
                onClick: handleHealthCheck,
              }, busyKey === 'health' ? '体检中...' : 'ComfyUI / PixAI 连通性体检'))),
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
          feedback
            ? h('div', {
                className: 'yqm-msg ' + (feedback.tone === 'ok' ? 'yqm-msg-ok' : feedback.tone === 'warn' ? 'yqm-msg-warn' : 'yqm-msg-err'),
                role: 'status',
              }, feedback.text)
            : null),

        /* 2. Connectivity Health Check Panel */
        h('div', { className: 'yqm-card', 'data-section': 'health-check' },
          h('div', { className: 'yqm-card-head' },
            h('div', { className: 'yqm-title' },
              h('span', null, '依赖连通性体检（ComfyUI & PixAI Tagger）'),
              health && health.checkedAt
                ? h('span', { className: 'yqm-hint' }, '检测时间：' + formatTime(health.checkedAt))
                : null),
            h('button', {
              type: 'button',
              className: 'yqm-btn yqm-btn-sm',
              disabled: busyKey === 'health',
              onClick: handleHealthCheck,
            }, busyKey === 'health' ? '检测中...' : '立即检测')),
          !health
            ? h('p', { className: 'yqm-hint' }, '按需点击“立即检测”探测 ComfyUI HTTP 连通性、PixAI Tagger Python 环境与脚本就绪状态，以及 TTS / QQ 通道状态。')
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
                      : (health.yunxiQq && health.yunxiQq.mounted ? '已挂载未连 WS' : '未挂载（独立模式）')))))),

        /* 3. Secure Credential Panel (DSH credentials store ONLY) */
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
              onClick: () => loadCredential(targetCredEnv).catch(() => {}),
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
              onChange: (e) => setSecretInput(e.target.value),
            }),
            h('button', {
              type: 'button',
              className: 'yqm-btn yqm-btn-primary',
              disabled: busyKey === 'cred-set' || (credential && credential.writable === false) || !secretInput.trim(),
              onClick: handleSaveCredential,
            }, busyKey === 'cred-set' ? '写入中...' : '安全写入凭据'),
            h('button', {
              type: 'button',
              className: 'yqm-btn yqm-btn-danger',
              disabled: busyKey === 'cred-unset' || (credential && credential.writable === false),
              onClick: handleClearCredential,
            }, busyKey === 'cred-unset' ? '清除中...' : '清除凭据'))),

        /* 4. TTS Backend + Dynamic Multi-Voice Table + Rate/Cache/Debounce Hot Overrides */
        h('div', { className: 'yqm-card', 'data-section': 'tts-and-overrides' },
          h('div', { className: 'yqm-card-head' },
            h('div', { className: 'yqm-title' },
              h('span', null, 'TTS 语音与富媒体热调参'),
              hasUnsaved
                ? h('span', { className: 'yqm-badge yqm-badge-warn' }, '有未保存改动')
                : h('span', { className: 'yqm-badge yqm-badge-ok' }, '已同步')),
            overridesData && overridesData.overridesPath
              ? h('span', { className: 'yqm-hint yqm-mono' }, String(overridesData.overridesPath))
              : null),

          h('div', { className: 'yqm-subtitle' }, 'TTS 后端与核心参数'),
          h('div', { className: 'yqm-grid2' },
            h('label', { className: 'yqm-field' },
              h('span', { className: 'yqm-label' }, 'TTS 后端引擎 (ttsBackend)'),
              h('select', {
                className: 'yqm-select',
                value: String(getVal('ttsBackend', 'fish')),
                onChange: (e) => setVal('ttsBackend', e.target.value),
              },
                h('option', { value: 'fish' }, 'Fish Audio 云端 API (fish)'),
                h('option', { value: 'local' }, '本机 Qwen3-TTS (local)'))),
            h('label', { className: 'yqm-field' },
              h('span', { className: 'yqm-label' }, 'Fish 模型 (fishModel)'),
              h('input', {
                className: 'yqm-input yqm-mono',
                type: 'text',
                value: String(getVal('fishModel', 's3-pro-free')),
                onChange: (e) => setVal('fishModel', e.target.value),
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
              }))),
          h('div', { className: 'yqm-grid2' },
            h('label', { className: 'yqm-field' },
              h('span', { className: 'yqm-label' }, 'Local TTS 默认声线指令 (localTtsDefaultInstructions)'),
              h('textarea', {
                className: 'yqm-textarea',
                placeholder: '描述本机 Qwen3-TTS 的默认语气与音色特征',
                value: String(getVal('localTtsDefaultInstructions', '')),
                onChange: (e) => setVal('localTtsDefaultInstructions', e.target.value),
              })),
            h('label', { className: 'yqm-field' },
              h('span', { className: 'yqm-label' }, 'Local TTS 超时 (localTtsTimeoutMs)'),
              h('input', {
                className: 'yqm-input',
                type: 'number',
                min: '10000',
                max: '600000',
                value: String(getVal('localTtsTimeoutMs', 300000)),
                onChange: (e) => setVal('localTtsTimeoutMs', e.target.value),
              }),
              h('span', { className: 'yqm-label', style: { marginTop: '6px' } }, '默认音色 ID (fishDefaultVoiceId)'),
              h('input', {
                className: 'yqm-input yqm-mono',
                type: 'text',
                placeholder: '留空或点击下方音色卡片“设为默认”',
                value: defaultVoiceId,
                onChange: (e) => setVal('fishDefaultVoiceId', e.target.value),
              }))),

          h('div', { className: 'yqm-card-head', style: { marginTop: '4px' } },
            h('div', { className: 'yqm-subtitle', style: { marginTop: 0 } }, '动态多音色预设表（保存后自动刷新 qq_tts_speak 工具描述）'),
            h('button', {
              type: 'button',
              className: 'yqm-btn yqm-btn-sm',
              onClick: addVoice,
            }, '+ 新增音色')),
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
                          onClick: () => removeVoice(idx),
                        }, '删除'))),
                    h('div', { className: 'yqm-grid3' },
                      h('label', { className: 'yqm-field' },
                        h('span', { className: 'yqm-label' }, '音色名称 (name)'),
                        h('input', {
                          className: 'yqm-input',
                          type: 'text',
                          placeholder: '例如：主声线',
                          value: v.name,
                          onChange: (e) => updateVoice(idx, 'name', e.target.value),
                        })),
                      h('label', { className: 'yqm-field' },
                        h('span', { className: 'yqm-label' }, 'Fish referenceId'),
                        h('input', {
                          className: 'yqm-input yqm-mono',
                          type: 'text',
                          placeholder: '<VOICE_REFERENCE_ID>',
                          value: v.referenceId,
                          onChange: (e) => updateVoice(idx, 'referenceId', e.target.value),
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
                          onChange: (e) => updateVoice(idx, 'volumeDb', e.target.value),
                        }))),
                    h('label', { className: 'yqm-field' },
                      h('span', { className: 'yqm-label' }, '风格与适用场景描述 (style)'),
                      h('input', {
                        className: 'yqm-input',
                        type: 'text',
                        placeholder: '向 AI 说明此声线的语气特点与适用场景',
                        value: v.style,
                        onChange: (e) => updateVoice(idx, 'style', e.target.value),
                      })));
                })),

          h('div', { className: 'yqm-subtitle' }, '发图限流、缓存上限与防抖门卫'),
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
              }))),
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
          h('div', { className: 'yqm-grid2' },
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
              }))),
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
              }))),

          h('div', { className: 'yqm-row', style: { paddingTop: '8px', borderTop: '1px solid var(--yqm-border)' } },
            h('button', {
              type: 'button',
              className: 'yqm-btn yqm-btn-primary',
              disabled: busyKey === 'save-overrides' || !hasUnsaved,
              onClick: handleSaveOverrides,
            }, busyKey === 'save-overrides' ? '保存并刷新工具中...' : '保存设置并刷新工具描述'),
            h('button', {
              type: 'button',
              className: 'yqm-btn',
              disabled: !hasUnsaved,
              onClick: () => { setDraft({}); setVoicesDraft(null); },
            }, '放弃修改'))),

        /* 5. Sticker Library Overview + One-Click healHashStickers() */
        h('div', { className: 'yqm-card', 'data-section': 'stickers' },
          h('div', { className: 'yqm-card-head' },
            h('div', { className: 'yqm-title' },
              h('span', null, '表情包库概览与跨盘自愈'),
              missingCount > 0 || healableCount > 0
                ? h('span', { className: 'yqm-badge yqm-badge-warn' },
                    '存在缺失/待修复（缺失 ' + missingCount + ' · 可自愈 ' + healableCount + '）')
                : h('span', { className: 'yqm-badge yqm-badge-ok' }, '路径完整')),
            h('button', {
              type: 'button',
              className: 'yqm-btn yqm-btn-sm yqm-btn-primary',
              disabled: busyKey === 'stickers-heal',
              onClick: handleHealStickers,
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
          h('form', { className: 'yqm-row', onSubmit: handleSearchStickers },
            h('input', {
              className: 'yqm-input yqm-grow',
              type: 'text',
              placeholder: '按名称或标签筛选已收藏表情包...',
              value: stickerQuery,
              onChange: (e) => setStickerQuery(e.target.value),
            }),
            h('button', {
              type: 'submit',
              className: 'yqm-btn yqm-btn-sm',
              disabled: busyKey === 'stickers-search',
            }, busyKey === 'stickers-search' ? '筛选中...' : '筛选')),
          stickers.length === 0
            ? h('p', { className: 'yqm-hint' }, '当前没有匹配的表情包条目。')
            : h('div', { className: 'yqm-sticker-scroll' },
                stickers.map((st, idx) => h('div', { key: (st.filename || st.name || '') + '-' + idx, className: 'yqm-item' },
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

    const inject = ['slots'];

    function apply(ctx) {
      if (typeof document !== 'undefined') {
        const injectStyle = () => {
          if (document.querySelector('style[data-plugin-css="' + PLUGIN_ID + '"]')) return () => {};
          const style = document.createElement('style');
          style.setAttribute('data-plugin', PLUGIN_ID);
          style.setAttribute('data-plugin-css', PLUGIN_ID);
          style.textContent = CSS;
          document.head.appendChild(style);
          return () => style.remove();
        };
        if (typeof ctx.effect === 'function') {
          ctx.effect(injectStyle, PLUGIN_ID + ': styles');
        } else {
          injectStyle();
        }
      }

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
