/** SOURCE OF TRUTH: the store's storefront filter settings — WHAT: which filter groups a collection or search page shows and in what order (availability, price, options, product extra fields, tags grouped by prefix such as `hand-large` → "Hand: Large", type, brand), kept in `store.preferences.storefrontFilters`, and the resolver both storefronts draw from (our theme's filter form and an imported theme's `collection.filters`) / WHY: Shopify's Search & discovery lets a merchant pick the filters; a store that never chose keeps today's filters. Pure, so the admin page and the browser can use it (`@commerce/core/filter-config`) */
import { z } from 'zod'
import { TAG_PREFIX } from './browse-params'
import { FILTER_SOURCES, groupId, KEYED_SOURCES } from './filter-groups'

export * from './filter-groups'

export const MAX_FILTER_GROUPS = 30

const METAFIELD_KEY = /^[a-z][a-z0-9_]{0,63}\.[a-z][a-z0-9_]{0,63}$/

export const FilterGroupConfigSchema = z
  .object({
    source: z.enum(FILTER_SOURCES),
    key: z.string().trim().toLowerCase().max(130).optional(),
    /** The shopper-facing name; blank uses the default (the option's or field's own name). */
    label: z.string().trim().max(60).optional(),
  })
  .refine(
    (g) => {
      if (!KEYED_SOURCES.includes(g.source)) return true
      if (!g.key) return false
      if (g.source === 'metafield') return METAFIELD_KEY.test(g.key)
      if (g.source === 'tagGroup') return TAG_PREFIX.test(g.key)
      return g.key.length <= 100
    },
    { message: 'This filter needs a valid key' },
  )
export type FilterGroupConfig = z.infer<typeof FilterGroupConfigSchema>

export const StorefrontFilterConfigSchema = z.object({
  groups: z.array(FilterGroupConfigSchema).max(MAX_FILTER_GROUPS),
})
export type StorefrontFilterConfig = z.infer<typeof StorefrontFilterConfigSchema>

/** A stored config, or null when there is none or it no longer reads (the default applies). */
export function readFilterConfig(raw: unknown): StorefrontFilterConfig | null {
  if (raw === null || raw === undefined) return null
  const parsed = StorefrontFilterConfigSchema.safeParse(raw)
  return parsed.success ? dedupeGroups(parsed.data) : null
}

/** Drops repeats (the first wins) and empty labels. */
export function dedupeGroups(config: StorefrontFilterConfig): StorefrontFilterConfig {
  const seen = new Set<string>()
  const groups: FilterGroupConfig[] = []
  for (const g of config.groups) {
    const id = groupId(g)
    if (seen.has(id)) continue
    seen.add(id)
    groups.push({
      source: g.source,
      ...(KEYED_SOURCES.includes(g.source) ? { key: g.key } : {}),
      ...(g.label ? { label: g.label } : {}),
    })
  }
  return { groups }
}

/** The extra fields the config filters by (`namespace.key`), or null when there is no config. */
export function configMetafieldKeys(config: StorefrontFilterConfig | null): string[] | null {
  if (!config) return null
  return config.groups.flatMap((g) => (g.source === 'metafield' && g.key ? [g.key] : []))
}
