import type { AppAccess } from '@commerce/core/billing'
import {
  APP_CATEGORIES,
  type CatalogueApp,
  matchesAppQuery,
} from '@commerce/core/app-catalogue'
import type { AppSummary } from '@/lib/app-summary'

/**
 * One app on the in-admin App Store (`/apps/store`, Shopify's App Store home, owner 1 Dec 2026):
 * its catalogue listing joined with what this store has (installed, price for this plan).
 * Only real apps this deployment ships; no made-up listings or ratings.
 */
export type StoreApp = {
  id: string
  name: string
  icon: string | null
  category: string
  kind: 'builtin' | 'connection'
  company: string | null
  tagline: string
  installed: boolean
  billing: AppAccess
  /** The catalogue entry, for search (keywords, highlights). */
  entry: CatalogueApp | null
}

/** The store's apps as the App Store lists them: installable ones, with their listing. */
export function storeApps(apps: AppSummary[], catalogue: CatalogueApp[]): StoreApp[] {
  const byId = new Map(catalogue.map((c) => [c.id, c]))
  return apps
    .filter((a) => !a.builtIn)
    .map((a) => {
      const entry = byId.get(a.id) ?? null
      return {
        id: a.id,
        name: a.name,
        icon: a.admin.icon,
        category: entry?.category ?? a.category ?? 'operations',
        kind: a.kind,
        company: a.company,
        tagline: entry?.tagline ?? a.description ?? '',
        installed: a.installed,
        billing: a.billing,
        entry,
      }
    })
    .sort(
      (a, b) =>
        Number(a.installed) - Number(b.installed) ||
        rank(a.category) - rank(b.category) ||
        a.name.localeCompare(b.name),
    )
}

const rank = (category: string) => {
  const i = (APP_CATEGORIES as readonly string[]).indexOf(category)
  return i === -1 ? APP_CATEGORIES.length : i
}

/** Categories that have apps, in the App Store's order. */
export function storeCategories(apps: StoreApp[]): string[] {
  return [...new Set(apps.map((a) => a.category))].sort((a, b) => rank(a) - rank(b))
}

/** Apps matching the search words and the picked category (null: every category). */
export function filterStoreApps(
  apps: StoreApp[],
  query: string,
  category: string | null,
): StoreApp[] {
  return apps.filter(
    (a) =>
      (category === null || a.category === category) &&
      (a.entry
        ? matchesAppQuery(a.entry, query)
        : !query || `${a.name} ${a.tagline}`.toLowerCase().includes(query.toLowerCase())),
  )
}

/**
 * The home's sections, as Shopify's "Picked for you": the top app of the first three categories
 * that still have one to install, then the other apps to install from outside companies, then
 * the rest of our own apps (installed ones too, with Open). Each app shows once.
 */
export function storeSections(apps: StoreApp[]): {
  top: StoreApp[]
  more: StoreApp[]
  ours: StoreApp[]
} {
  const top: StoreApp[] = []
  for (const category of storeCategories(apps)) {
    const first = apps.find((a) => a.category === category && !a.installed)
    if (first) top.push(first)
    if (top.length === 3) break
  }
  const picked = new Set(top.map((a) => a.id))
  const rest = apps.filter((a) => !picked.has(a.id))
  return {
    top,
    more: rest.filter((a) => a.kind === 'connection' && !a.installed),
    ours: rest.filter((a) => a.kind === 'builtin'),
  }
}
