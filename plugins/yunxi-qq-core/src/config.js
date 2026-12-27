/**
 * Configuration facade for `yunxi-qq-core`.
 *
 * Internal module DAG (strictly acyclic):
 * - `./config/schema.js`     : pure leaf (allowlist, forbidden keys, defaults, Schemastery schema, `listOf`)
 * - `./config/overrides.js`  : validation, normalization, atomic hot-override persistence (`schema.js` + `atomic-fs.js`)
 * - `./config/patch-yaml.js` : zero-dependency YAML parser & mneme hard-wall checks (`schema.js` only)
 */
export * from './config/schema.js'
export * from './config/overrides.js'
export * from './config/patch-yaml.js'
