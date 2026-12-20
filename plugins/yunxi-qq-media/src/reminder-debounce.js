const DROP_CONTEXT_NAMES = new Set(['sandbox:policy', 'approval:policy']);
const MEMORY_MUTATING_TOOLS = new Set([
  'memory_save',
  'memory_pin',
  'memory_update',
  'memory_delete',
  'memory_archive',
  'memory_forget',
]);

const RELATIVE_AGE_RE =
  /(?:刚刚|\d+\s*(?:秒钟?|分钟|小时|天|周|个月|年)前|\bjust\s+now\b|\b\d+\s*(?:sec(?:ond)?s?|min(?:ute)?s?|hours?|hrs?|h|days?|d|weeks?|w|months?|mo|years?|yrs?|y)\s+ago\b)/gi;

const DELTA_HEADER = '[记忆库增量补充]';

// Real dsh-mneme entries start at column 0 with `- [type] ...` or `- [线索/type] ...` / `- [hint/type] ...`.
// Require at least 2 chars inside brackets so Markdown checkboxes (`- [ ]`, `- [x]`) are never mistaken for entries.
const TYPED_ENTRY_START_RE = /^-\s+\[[^\]]{2,}\]/;
const BULLET_ENTRY_START_RE = /^-\s+\S/;
const GRAPH_HINT_HEADER_RE = /^(?:\[检索线索\]|\[Retrieval hints\])/i;

// Non-entry structural/decorative headers, notices, and wrappers that must not be treated as memory entries
// and must terminate any preceding multi-line entry block.
const STRUCTURAL_LINE_PATTERNS = [
  /^\[记忆库\]/,
  /^\[Memory\]/i,
  /^\[检索线索\]/,
  /^\[Retrieval hints\]/i,
  /^\[当前时间[:：]/,
  /^\[Current time[:：]/i,
  /^\[短期上下文\]/,
  /^\[Short-term context\]/i,
  /^\[仓库地志\]/,
  /^\[Repo atlas\]/i,
  /^\[记忆库增量补充\]/,
  /^〔约束\/偏好类另有\s*\d+\s*条未展示〕$/,
  /^\[\d+\s+more constraint\/preference entries not shown\]$/i,
  /^<\/?[a-z][a-z0-9_-]*(?:\s[^>]*)?>$/i,
  /^<<<.*>>>$/,
  /^#{1,6}\s+/,
  /^(?:[-*_]){3,}$/,
];

function isStructuralLine(trimmedLine) {
  if (!trimmedLine) return true;
  return STRUCTURAL_LINE_PATTERNS.some((re) => re.test(trimmedLine));
}

export function normalizeMemoryText(text) {
  return String(text ?? '')
    .replace(/\r\n/g, '\n')
    .replace(RELATIVE_AGE_RE, '<age>')
    .split('\n')
    .map((line) => line.replace(/[ \t]+/g, ' ').trim())
    .filter(Boolean)
    .join('\n');
}

export function parseMemoryBlock(rawText) {
  const text = String(rawText ?? '').replace(/\r\n/g, '\n');
  if (!text.trim()) {
    return { kind: 'empty', entries: [] };
  }

  const lines = text.split('\n');
  const hasTypedEntries = lines.some((line) => TYPED_ENTRY_START_RE.test(line));
  const entryStartRe = hasTypedEntries ? TYPED_ENTRY_START_RE : BULLET_ENTRY_START_RE;
  const hasAnyEntry = hasTypedEntries || lines.some((line) => BULLET_ENTRY_START_RE.test(line));

  if (!hasAnyEntry) {
    const nonStructuralLines = lines.map((l) => l.trim()).filter((l) => l && !isStructuralLine(l));
    if (nonStructuralLines.length === 0) {
      return { kind: 'structural_only', entries: [] };
    }
    const fp = normalizeMemoryText(text);
    return {
      kind: 'fallback',
      entries: fp ? [{ raw: text, fingerprint: fp, sectionHeader: null }] : [],
    };
  }

  /** @type {Array<{ raw: string, fingerprint: string, sectionHeader: string | null }>} */
  const entries = [];
  let currentLines = null;
  let pendingBlanks = [];
  let currentSectionHeader = null;
  let activeGraphHeader = null;

  const flushCurrent = () => {
    if (!currentLines) return;
    const raw = currentLines.join('\n');
    const fingerprint = normalizeMemoryText(raw);
    if (fingerprint) {
      entries.push({
        raw,
        fingerprint,
        sectionHeader: currentSectionHeader,
      });
    }
    currentLines = null;
    pendingBlanks = [];
    currentSectionHeader = null;
  };

  for (const line of lines) {
    const trimmed = line.trim();

    if (!trimmed) {
      if (currentLines) {
        pendingBlanks.push(line);
      }
      continue;
    }

    if (entryStartRe.test(line)) {
      flushCurrent();
      currentLines = [line];
      currentSectionHeader = activeGraphHeader;
      continue;
    }

    if (isStructuralLine(trimmed)) {
      flushCurrent();
      if (GRAPH_HINT_HEADER_RE.test(trimmed)) {
        activeGraphHeader = line;
      } else if (
        /^\[(?:记忆库|Memory|短期上下文|Short-term context|仓库地志|Repo atlas|当前时间|Current time)/i.test(trimmed)
      ) {
        activeGraphHeader = null;
      }
      continue;
    }

    // Continuation lines belonging to the active memory entry (e.g. affectiveNote, conflictNote, summaryScope)
    if (currentLines) {
      if (pendingBlanks.length > 0) {
        currentLines.push(...pendingBlanks);
        pendingBlanks = [];
      }
      currentLines.push(line);
    }
  }

  flushCurrent();

  if (entries.length === 0) {
    return { kind: 'structural_only', entries: [] };
  }

  return { kind: 'entries', entries };
}

function buildDeltaText(newEntries) {
  const lines = [DELTA_HEADER];
  let emittedGraphHeader = null;
  for (const entry of newEntries) {
    if (entry.sectionHeader && entry.sectionHeader !== emittedGraphHeader) {
      lines.push(entry.sectionHeader);
      emittedGraphHeader = entry.sectionHeader;
    }
    lines.push(entry.raw);
  }
  return lines.join('\n');
}

export function extractMemoryFingerprints(text) {
  const parsed = parseMemoryBlock(text);
  return new Set(parsed.entries.map((e) => e.fingerprint));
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
      const state = sessions.get(sid);

      if (rawText.trim() === '') {
        nextContexts.push({
          ...entry,
          name: 'memory-debounced',
          text: state ? state.lastEmittedText : rawText,
        });
        continue;
      }

      const parsed = parseMemoryBlock(rawText);
      const currentFingerprints = new Set(parsed.entries.map((e) => e.fingerprint));

      let outText = rawText;
      if (!state) {
        sessions.set(sid, {
          lastEmittedText: rawText,
          seenFingerprints: new Set(currentFingerprints),
          turnsSinceEmit: 0,
        });
        outText = rawText;
      } else {
        const nextTurns = state.turnsSinceEmit + 1;
        const shouldRefresh = nextTurns >= refreshTurns;

        if (parsed.kind === 'structural_only') {
          state.turnsSinceEmit = nextTurns;
          outText = state.lastEmittedText;
        } else if (shouldRefresh) {
          state.seenFingerprints = new Set(currentFingerprints);
          state.lastEmittedText = rawText;
          state.turnsSinceEmit = 0;
          outText = rawText;
        } else if (parsed.kind === 'fallback') {
          const hasNew = [...currentFingerprints].some((fp) => !state.seenFingerprints.has(fp));
          if (hasNew) {
            for (const fp of currentFingerprints) state.seenFingerprints.add(fp);
            state.lastEmittedText = rawText;
            state.turnsSinceEmit = 0;
            outText = rawText;
          } else {
            state.turnsSinceEmit = nextTurns;
            outText = state.lastEmittedText;
          }
        } else {
          const newEntries = [];
          const seenInTurn = new Set();
          for (const item of parsed.entries) {
            if (!state.seenFingerprints.has(item.fingerprint) && !seenInTurn.has(item.fingerprint)) {
              newEntries.push(item);
              seenInTurn.add(item.fingerprint);
            }
          }

          if (newEntries.length === 0) {
            state.turnsSinceEmit = nextTurns;
            outText = state.lastEmittedText;
          } else if (state.seenFingerprints.size === 0) {
            for (const item of newEntries) state.seenFingerprints.add(item.fingerprint);
            state.lastEmittedText = rawText;
            state.turnsSinceEmit = 0;
            outText = rawText;
          } else {
            const deltaText = buildDeltaText(newEntries);
            for (const item of newEntries) state.seenFingerprints.add(item.fingerprint);
            state.lastEmittedText = deltaText;
            state.turnsSinceEmit = 0;
            outText = deltaText;
          }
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
