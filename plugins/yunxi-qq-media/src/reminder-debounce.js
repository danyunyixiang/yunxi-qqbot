const DROP_CONTEXT_NAMES = new Set(['sandbox:policy', 'approval:policy']);
const MEMORY_MUTATING_TOOLS = new Set([
  'memory_update',
  'memory_delete',
  'memory_archive',
  'memory_forget',
]);

const RELATIVE_AGE_RE =
  /(?:刚刚|\d+\s*(?:秒钟?|分钟|小时|天|周|个月|年)前|\bjust\s+now\b|\b\d+\s*(?:sec(?:ond)?s?|min(?:ute)?s?|hours?|hrs?|days?|weeks?|months?|years?)\s+ago\b)/gi;

export function normalizeMemoryText(text) {
  return String(text ?? '')
    .replace(/\r\n/g, '\n')
    .replace(RELATIVE_AGE_RE, '<age>')
    .split('\n')
    .map((line) => line.replace(/[ \t]+/g, ' ').trim())
    .filter(Boolean)
    .join('\n');
}

export function extractMemoryFingerprints(text) {
  const norm = normalizeMemoryText(text);
  if (!norm) return new Set();
  return new Set(norm.split('\n').filter(Boolean));
}

export function createReminderDebounceGate({ getEnabled, getRefreshTurns }) {
  /** @type {Map<string, { lastEmittedText: string, seenFingerprints: Set<string>, turnsSinceEmit: number }>} */
  const sessions = new Map();

  function sessionIdOf(promptCtx) {
    const id =
      promptCtx?.agent?.session?.id ??
      promptCtx?.agent?.session?.header?.id ??
      promptCtx?.session?.id ??
      promptCtx?.session?.header?.id ??
      promptCtx?.sessionId;
    return id === undefined || id === null || id === '' ? '_' : String(id);
  }

  function resetSession(sessionId) {
    if (!sessionId) return;
    sessions.delete(String(sessionId));
  }

  function transformAssembly(assembly, promptCtx) {
    if (typeof getEnabled === 'function' && !getEnabled()) return assembly;
    if (!assembly || !Array.isArray(assembly.contexts)) return assembly;

    const refreshTurns = Math.max(
      1,
      Number(typeof getRefreshTurns === 'function' ? getRefreshTurns() : 25) || 25,
    );
    const sid = sessionIdOf(promptCtx);
    const nextContexts = [];

    for (const entry of assembly.contexts) {
      if (!entry || DROP_CONTEXT_NAMES.has(entry.name)) continue;

      if (entry.name !== 'memory') {
        nextContexts.push(entry);
        continue;
      }

      const rawText = typeof entry.text === 'string' ? entry.text : String(entry.text ?? '');
      const currentFingerprints = extractMemoryFingerprints(rawText);
      const state = sessions.get(sid);

      let outText = rawText;
      if (!state) {
        sessions.set(sid, {
          lastEmittedText: rawText,
          seenFingerprints: new Set(currentFingerprints),
          turnsSinceEmit: 0,
        });
      } else {
        const hasNewOrModified = [...currentFingerprints].some((fp) => !state.seenFingerprints.has(fp));
        const nextTurns = state.turnsSinceEmit + 1;
        const shouldRefresh = nextTurns >= refreshTurns;

        if (hasNewOrModified) {
          for (const fp of currentFingerprints) state.seenFingerprints.add(fp);
          state.lastEmittedText = rawText;
          state.turnsSinceEmit = 0;
          outText = rawText;
        } else if (shouldRefresh) {
          state.seenFingerprints = new Set(currentFingerprints);
          state.lastEmittedText = rawText;
          state.turnsSinceEmit = 0;
          outText = rawText;
        } else {
          state.turnsSinceEmit = nextTurns;
          outText = state.lastEmittedText;
        }
      }

      nextContexts.push({
        ...entry,
        name: 'memory-debounced',
        text: outText,
      });
    }

    assembly.contexts = nextContexts;
    return assembly;
  }

  function handleSessionEvent(...args) {
    const session = args.length >= 2 ? args[0] : args[0]?.session;
    const raw = args.length >= 2 ? args[1] : args[0];
    const sid =
      session?.header?.id ??
      session?.id ??
      raw?.sessionId ??
      raw?.session?.id ??
      raw?.session?.header?.id;
    if (sid === undefined || sid === null || sid === '') return;

    const type = String(raw?.type ?? '');
    if (type === 'compaction/end') {
      resetSession(sid);
      return;
    }

    if (type === 'tool/call' || type === 'tool/result' || type === 'tools/post-execute') {
      const data = raw?.data ?? {};
      const names = [
        data?.name,
        data?.toolName,
        data?.tool,
        data?.message?.toolName,
        data?.message?.name,
      ];
      if (Array.isArray(data?.message?.content)) {
        for (const block of data.message.content) {
          if (block?.toolName) names.push(block.toolName);
          if (block?.name) names.push(block.name);
        }
      }
      if (names.some((n) => typeof n === 'string' && MEMORY_MUTATING_TOOLS.has(n))) {
        resetSession(sid);
      }
    }
  }

  return { transformAssembly, handleSessionEvent, resetSession, sessions };
}
