import 'server-only'

/**
 * SOURCE OF TRUTH: the own editor's fields-only section config, built on the SERVER. WHAT
 * `fieldManifest(apps, packs)` runs today's section configs (`createBlocksConfig`, the same one
 * Customize uses) and keeps only what the editor reads: each type's `label`, `fields` and
 * `defaultProps`, and the Add picker's `categories`. Functions (renders, `resolveData`) are
 * dropped; a list's `getItemSummary` becomes a recipe (`item-summary.ts`), so the browser loads plain JSON instead of every section's
 * React code and Puck (`/api/own-editor/fields`). Cached per apps + packs.
 */
import { createBlocksConfig } from '@commerce/blocks/puck'
import { APP_BLOCK_SOURCES } from '../../../../../commerce.blocks.config'
import type { ConfigLike } from '@/lib/own-editor/config'
import { recipesIn } from '@/lib/own-editor/item-summary'

const cache = new Map<string, string>()

/** A copy without functions (they cannot travel as JSON). */
function plain(value: unknown): unknown {
  if (typeof value === 'function') return undefined
  if (Array.isArray(value)) return value.map(plain)
  if (value && typeof value === 'object') {
    const out: Record<string, unknown> = {}
    for (const [k, v] of Object.entries(value)) {
      const p = plain(v)
      if (p !== undefined) out[k] = p
    }
    return out
  }
  return value
}

type Component = { label?: string; fields?: unknown; defaultProps?: unknown }

/** The manifest as JSON text (`ConfigLike`). */
export function fieldManifest(apps: readonly string[], packs: readonly string[]): string {
  const key = `${[...apps].sort().join(',')}|${[...packs].sort().join(',')}`
  const hit = cache.get(key)
  if (hit) return hit
  const none = async () => []
  const config = createBlocksConfig(none, { themePacks: packs }, APP_BLOCK_SOURCES, new Set(apps))
  const manifest: ConfigLike = {
    categories: plain(config.categories) as ConfigLike['categories'],
    components: Object.fromEntries(
      Object.entries(config.components as Record<string, Component>).map(([type, c]) => [
        type,
        plain({ label: c.label, fields: recipesIn(c.fields), defaultProps: c.defaultProps }),
      ]),
    ),
  }
  const json = JSON.stringify(manifest)
  cache.set(key, json)
  return json
}
