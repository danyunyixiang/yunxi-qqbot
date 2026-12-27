/**
 * Strictly resolve Fish Audio API key from DSH credentials service or process.env[fishApiKeyEnv].
 * NEVER reads plaintext fishApiKey from config or overrides.
 */
export async function resolveFishApiKey(ctx, rt) {
  const envName = String(rt?.fishApiKeyEnv || 'FISH_AUDIO_API_KEY').trim();
  if (!envName) return '';

  const credentials = ctx?.reflect?.get?.('credentials') ?? ctx?.get?.('credentials');
  if (credentials && typeof credentials.resolve === 'function') {
    try {
      const resolved = await credentials.resolve(envName);
      if (resolved?.value) return String(resolved.value).trim();
    } catch {
      // Fall through to process.env
    }
  }
  const fromEnv = String(process.env[envName] ?? '').trim();
  return fromEnv;
}

export function describeDefaultVoice(defaultVoiceId, presets) {
  if (!defaultVoiceId) return 'Fish 默认声线';
  const hit = presets.find((p) => p.referenceId === defaultVoiceId);
  return hit ? hit.name : `主默认音色(${defaultVoiceId.slice(0, 8)})`;
}

export function buildVoiceCatalogHint(defaultVoiceId, presets) {
  const defaultName = describeDefaultVoice(defaultVoiceId, presets);
  if (!Array.isArray(presets) || presets.length === 0) {
    return defaultVoiceId
      ? `当前已配置主默认音色（id:${defaultVoiceId.slice(0, 8)}），未配置额外预设，留空 voice 即可使用。`
      : '当前未配置预设音色，留空 voice 将使用 Fish 默认声线。';
  }
  const items = presets.map((p) => {
    const tag = p.referenceId === defaultVoiceId ? '【主默认】' : '【辅助】';
    return `${p.name}${tag}${p.style ? `：${p.style}` : ''}`;
  });
  return `当前可用音色清单（默认留空走「${defaultName}」）：${items.join('；')}。`;
}

export function resolveFishVoice({ requestedVoice, defaultVoiceId, presets }) {
  const list = Array.isArray(presets) ? presets : [];
  const voiceQuery = String(requestedVoice ?? '').trim();

  if (!voiceQuery) {
    if (defaultVoiceId) {
      const defMatch = list.find((p) => p.referenceId === defaultVoiceId);
      return {
        referenceId: defaultVoiceId,
        label: defMatch ? `${defMatch.name}（主默认）` : '主默认音色',
        isDefault: true,
        volumeDb: defMatch?.volumeDb ?? 0,
      };
    }
    return { referenceId: '', label: 'Fish 默认声线', isDefault: true, volumeDb: 0 };
  }

  const lower = voiceQuery.toLowerCase();

  const exact = list.find((p) => p.name.toLowerCase() === lower);
  if (exact) {
    const isDef = Boolean(defaultVoiceId && exact.referenceId === defaultVoiceId);
    return {
      referenceId: exact.referenceId,
      label: isDef ? `${exact.name}（主默认）` : `${exact.name}（已切换）`,
      isDefault: isDef,
      volumeDb: exact.volumeDb ?? 0,
    };
  }

  const subMatches = list.filter(
    (p) => p.name.toLowerCase().includes(lower) || lower.includes(p.name.toLowerCase()),
  );
  if (subMatches.length === 1) {
    const picked = subMatches[0];
    const isDef = Boolean(defaultVoiceId && picked.referenceId === defaultVoiceId);
    return {
      referenceId: picked.referenceId,
      label: isDef ? `${picked.name}（主默认）` : `${picked.name}（已切换）`,
      isDefault: isDef,
      volumeDb: picked.volumeDb ?? 0,
    };
  }

  if (/^[a-f0-9]{24,64}$/i.test(voiceQuery)) {
    const isDef = Boolean(defaultVoiceId && voiceQuery.toLowerCase() === defaultVoiceId.toLowerCase());
    return {
      referenceId: voiceQuery,
      label: isDef ? `主默认(id:${voiceQuery.slice(0, 8)})` : `自定义音色(id:${voiceQuery.slice(0, 8)})`,
      isDefault: isDef,
      volumeDb: 0,
    };
  }

  const availableNames = list.map((p) => p.name);
  const hint =
    availableNames.length > 0
      ? `当前可用预设音色：${availableNames.join('、')}（或留空 voice 默认使用「${describeDefaultVoice(defaultVoiceId, list)}」）。`
      : `当前未配置命名预设，请留空 voice 以使用默认音色（${describeDefaultVoice(defaultVoiceId, list)}）。`;
  throw new Error(`qq_tts_speak: 未找到名为 "${voiceQuery}" 的音色。${hint}请改用上述准确名称重试。`);
}
