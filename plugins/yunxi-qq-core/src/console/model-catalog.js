import { readFileSync } from 'node:fs'
import {
  KNOWN_REASONING_EFFORTS,
  parseLlmCatalogFromYaml,
  resolveProfilePatchPath,
} from '../config.js'

export function extractEffortsFromModelMeta(meta) {
  if (!meta || typeof meta !== 'object') {
    return { efforts: null, defaultEffort: '' }
  }
  const reasoning = meta.reasoning
  if (reasoning && typeof reasoning === 'object') {
    const list = Array.isArray(reasoning.efforts)
      ? reasoning.efforts
          .map((e) => (typeof e === 'string' ? e : e?.id))
          .map((s) => String(s ?? '').trim())
          .filter(Boolean)
      : []
    const unique = [...new Set(list)]
    return {
      efforts: unique,
      defaultEffort: String(reasoning.defaultEffort ?? '').trim(),
    }
  }
  if (Array.isArray(meta.reasoningEfforts)) {
    const unique = [...new Set(meta.reasoningEfforts.map((s) => String(s ?? '').trim()).filter(Boolean))]
    return { efforts: unique, defaultEffort: '' }
  }
  if (meta.reasoningEfforts && typeof meta.reasoningEfforts === 'object') {
    const unique = [...new Set(Object.keys(meta.reasoningEfforts).map((s) => String(s).trim()).filter(Boolean))]
    return { efforts: unique, defaultEffort: '' }
  }
  return { efforts: null, defaultEffort: '' }
}

function readYamlCatalogBestEffort({ config, ctx }) {
  try {
    const patchPath = resolveProfilePatchPath({ config, ctx })
    if (!patchPath) return { providers: [], hostDefault: null }
    return parseLlmCatalogFromYaml(readFileSync(patchPath, 'utf8'))
  } catch {
    return { providers: [], hostDefault: null }
  }
}

export async function collectModelCatalog({ ctx, config, baseConfig, overridesRef }) {
  const yamlCatalog = readYamlCatalogBestEffort({ config, ctx })
  const yamlByProvider = new Map()
  for (const yp of yamlCatalog.providers) {
    const modelMap = new Map()
    for (const ym of yp.models) {
      modelMap.set(ym.id, ym)
    }
    yamlByProvider.set(yp.id, { displayName: yp.displayName, models: modelMap })
  }

  let providers = []

  // 1) Primary: DSH host `llm` service (listProviders + listModels + optional resolveModelInfo)
  const llm = ctx?.reflect?.get?.('llm') ?? ctx?.get?.('llm')
  if (llm && typeof llm.listProviders === 'function' && typeof llm.listModels === 'function') {
    let rawProviders = []
    try {
      rawProviders = (await llm.listProviders()) ?? []
    } catch {
      rawProviders = []
    }
    const rows = await Promise.all(
      (Array.isArray(rawProviders) ? rawProviders : []).map(async (p) => {
        const pid = String(p?.id ?? p ?? '').trim()
        if (!pid) return null
        const yamlProv = yamlByProvider.get(pid)
        const displayName =
          String(p?.displayName ?? p?.name ?? '').trim() || yamlProv?.displayName || pid
        let rawModels = []
        try {
          rawModels = (await llm.listModels(pid)) ?? []
        } catch {
          rawModels = []
        }
        const models = await Promise.all(
          (Array.isArray(rawModels) ? rawModels : []).map(async (m) => {
            const mid = String(m?.id ?? '').trim()
            if (!mid) return null
            const yamlModel = yamlProv?.models?.get(mid)
            let { efforts, defaultEffort } = extractEffortsFromModelMeta(m)
            if (efforts === null && typeof llm.resolveModelInfo === 'function') {
              try {
                const info = await llm.resolveModelInfo(pid, mid)
                const resolved = extractEffortsFromModelMeta(info)
                if (resolved.efforts !== null) {
                  efforts = resolved.efforts
                  defaultEffort = resolved.defaultEffort || defaultEffort
                } else if (
                  info &&
                  typeof info === 'object' &&
                  Object.prototype.hasOwnProperty.call(info, 'reasoning') &&
                  !info.reasoning
                ) {
                  efforts = []
                }
              } catch {
                // Best-effort per model
              }
            }
            if (efforts === null && yamlModel && Array.isArray(yamlModel.reasoningEfforts)) {
              efforts = [...yamlModel.reasoningEfforts]
            }
            return {
              id: mid,
              name: String(m?.name ?? '').trim() || yamlModel?.name || mid,
              reasoningEfforts: efforts,
              defaultReasoningEffort: defaultEffort,
            }
          }),
        )
        return {
          id: pid,
          displayName,
          models: models.filter(Boolean),
        }
      }),
    )
    providers = rows.filter(Boolean)
  }

  // 2) Secondary: DSH `modelCatalog` service if `llm` returned nothing
  if (providers.length === 0) {
    const catalog = ctx?.reflect?.get?.('modelCatalog') ?? ctx?.get?.('modelCatalog')
    if (catalog) {
      let groups = []
      try {
        groups = (await catalog.list?.()) ?? catalog.groups ?? []
      } catch {
        groups = []
      }
      providers = (Array.isArray(groups) ? groups : [])
        .map((g) => {
          const pid = String(g?.id ?? '').trim()
          if (!pid) return null
          const yamlProv = yamlByProvider.get(pid)
          const displayName =
            String(g?.displayName ?? g?.name ?? '').trim() || yamlProv?.displayName || pid
          const models = (Array.isArray(g?.models) ? g.models : [])
            .map((m) => {
              const mid = String(m?.id ?? '').trim()
              if (!mid) return null
              const yamlModel = yamlProv?.models?.get(mid)
              const extracted = extractEffortsFromModelMeta(m)
              const efforts =
                extracted.efforts !== null
                  ? extracted.efforts
                  : yamlModel && Array.isArray(yamlModel.reasoningEfforts)
                    ? [...yamlModel.reasoningEfforts]
                    : null
              return {
                id: mid,
                name: String(m?.name ?? '').trim() || yamlModel?.name || mid,
                reasoningEfforts: efforts,
                defaultReasoningEffort: extracted.defaultEffort,
              }
            })
            .filter(Boolean)
          return { id: pid, displayName, models }
        })
        .filter(Boolean)
    }
  }

  // 3) Tertiary: `cordis.patch.yml` llm-pi-ai providers fallback
  if (providers.length === 0 && yamlCatalog.providers.length > 0) {
    providers = yamlCatalog.providers.map((p) => ({
      id: p.id,
      displayName: p.displayName || p.id,
      models: p.models.map((m) => ({
        id: m.id,
        name: m.name || m.id,
        reasoningEfforts: m.reasoningEfforts,
        defaultReasoningEffort: '',
      })),
    }))
  }

  // Host global default (`agentDefaultModel` service -> YAML fallback)
  let hostDefault = null
  try {
    const adm = ctx?.reflect?.get?.('agentDefaultModel') ?? ctx?.get?.('agentDefaultModel')
    const sel = adm?.currentSelection?.()
    if (sel && (sel.provider || sel.model || sel.reasoningEffort)) {
      hostDefault = {
        provider: String(sel.provider ?? '').trim(),
        model: String(sel.model ?? '').trim(),
        reasoningEffort: String(sel.reasoningEffort ?? '').trim(),
      }
    }
  } catch {
    // Ignore
  }
  if (!hostDefault && yamlCatalog.hostDefault) {
    hostDefault = { ...yamlCatalog.hostDefault }
  }

  const curOv = overridesRef?.current ?? {}
  return {
    ok: true,
    providers,
    hostDefault,
    current: {
      provider: String(config?.provider ?? '').trim(),
      model: String(config?.model ?? '').trim(),
      reasoningEffort: String(config?.reasoningEffort ?? '').trim(),
    },
    base: {
      provider: String(baseConfig?.provider ?? '').trim(),
      model: String(baseConfig?.model ?? '').trim(),
      reasoningEffort: String(baseConfig?.reasoningEffort ?? '').trim(),
    },
    overrides: {
      provider: Object.prototype.hasOwnProperty.call(curOv, 'provider') ? curOv.provider : null,
      model: Object.prototype.hasOwnProperty.call(curOv, 'model') ? curOv.model : null,
      reasoningEffort: Object.prototype.hasOwnProperty.call(curOv, 'reasoningEffort') ? curOv.reasoningEffort : null,
    },
    knownReasoningEfforts: [...KNOWN_REASONING_EFFORTS],
  }
}
