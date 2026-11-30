/** SOURCE OF TRUTH: rollout catalog changes — applyCatalogSettings, revertCatalogSettings,
 *   rolloutCatalogOptions, catalogChangesMustExist, changeTarget, changeValue
 * WHAT:  Shopify's "Catalogs" in a rollout's Add changes: at the rollout's start a catalog takes
 *        the status, price adjustment and "Include compare-at price" the rollout set; an event
 *        puts back what it replaced at its end, only while the catalog still shows the
 *        rollout's settings (a hand edit meanwhile stays).
 * WHY:   A Gulf sale (10% off in the Gulf catalog, or a draft catalog going live) is prepared
 *        ahead and goes live at midnight with nobody clicking. Prices stay server side: the
 *        storefront reads the catalog row as always (`storeMarketCatalogs`), and the write
 *        drops its cached pages through the catalog table's trigger.
 * WHERE: `applyRolloutChange` / `revertRolloutChange` (changes.ts), the rollout service, the
 *        rollout page's Catalogs change (`rollouts.listCatalogs`).
 */
import { type CatalogStatus, catalog, market } from '@commerce/db'
import { and, asc, eq, inArray } from 'drizzle-orm'
import type { z } from 'zod'
import type { StoreContext } from '../context'
import { RolloutError, type RolloutSaveSchema } from './schema'

type Change = z.output<typeof RolloutSaveSchema>['changes'][number]

/** What a catalog change sets (and, as `previous`, what it replaced). */
export type CatalogSettings = {
  status: CatalogStatus
  priceAdjustmentBp: number
  includeCompareAt: boolean
}

/** The row a change writes: its theme, discount or catalog id (none for the checkout). */
export function changeTarget(c: Change): string | null {
  if (c.kind === 'theme') return c.themeId
  if (c.kind === 'discount') return c.discountId
  if (c.kind === 'catalog') return c.catalogId
  return null
}

/** The value a change stores. */
export function changeValue(c: Change): unknown {
  if (c.kind === 'checkout_branding') return c.branding
  if (c.kind === 'discount') return { status: c.status }
  if (c.kind === 'catalog') {
    return {
      status: c.status,
      priceAdjustmentBp: c.priceAdjustmentBp,
      includeCompareAt: c.includeCompareAt,
    } satisfies CatalogSettings
  }
  return {}
}

/** A stored catalog change's settings, read defensively (jsonb). */
export function catalogSettingsOf(value: unknown): CatalogSettings {
  const v = (value ?? {}) as Partial<CatalogSettings>
  return {
    status: v.status === 'draft' ? 'draft' : 'active',
    priceAdjustmentBp: typeof v.priceAdjustmentBp === 'number' ? v.priceAdjustmentBp : 0,
    includeCompareAt: v.includeCompareAt !== false,
  }
}

/** Refuses a save naming a catalog that does not exist, or changing a rupee catalog's prices. */
export async function catalogChangesMustExist(ctx: StoreContext, changes: Change[]): Promise<void> {
  const ids = [...new Set(changes.flatMap((c) => (c.kind === 'catalog' ? [c.catalogId] : [])))]
  if (ids.length === 0) return
  const found = await ctx.tx
    .select({ id: catalog.id })
    .from(catalog)
    .where(inArray(catalog.id, ids))
  if (found.length !== ids.length) {
    throw new RolloutError(
      'ROLLOUT_INVALID',
      'A catalog in this rollout does not exist',
      ctx.storeId,
    )
  }
  for (const c of changes) {
    if (c.kind !== 'catalog') continue
    const problem = await problemWith(ctx, c.catalogId, catalogSettingsOf(changeValue(c)))
    if (problem) throw new RolloutError('ROLLOUT_INVALID', problem, ctx.storeId)
  }
}

/** Why the settings cannot go on the catalog now; null when they can. */
async function problemWith(
  ctx: StoreContext,
  catalogId: string,
  next: CatalogSettings,
): Promise<string | null> {
  if (next.priceAdjustmentBp === 0 && next.includeCompareAt) return null
  // The same rule as the catalog page: a rupee market charges each product's own price.
  const [rupee] = await ctx.tx
    .select({ name: market.name })
    .from(market)
    .where(and(eq(market.catalogId, catalogId), eq(market.currency, 'INR')))
    .limit(1)
  return rupee
    ? `${rupee.name} sells in rupees, where a catalog cannot change prices. Remove the catalog's price change from this rollout.`
    : null
}

/**
 * Puts the rollout's settings on the catalog; returns what they replaced, or a reason it
 * cannot apply (the catalog was deleted, or a rupee market uses it with a price change).
 */
export async function applyCatalogSettings(
  ctx: StoreContext,
  catalogId: string,
  value: unknown,
): Promise<{ previous: CatalogSettings } | { problem: string }> {
  const [row] = await ctx.tx
    .select({
      status: catalog.status,
      priceAdjustmentBp: catalog.priceAdjustmentBp,
      includeCompareAt: catalog.includeCompareAt,
    })
    .from(catalog)
    .where(eq(catalog.id, catalogId))
  if (!row) return { problem: 'A catalog in this rollout was deleted.' }
  const next = catalogSettingsOf(value)
  const problem = await problemWith(ctx, catalogId, next)
  if (problem) return { problem }
  await ctx.tx
    .update(catalog)
    .set({ ...next, updatedAt: new Date() })
    .where(eq(catalog.id, catalogId))
  return { previous: row }
}

/** Puts back what a catalog change replaced while the catalog still shows the rollout's settings. */
export async function revertCatalogSettings(
  ctx: StoreContext,
  catalogId: string,
  value: unknown,
  previous: unknown,
): Promise<boolean> {
  const set = catalogSettingsOf(value)
  const back = catalogSettingsOf(previous)
  const rows = await ctx.tx
    .update(catalog)
    .set({ ...back, updatedAt: new Date() })
    .where(
      and(
        eq(catalog.id, catalogId),
        eq(catalog.status, set.status),
        eq(catalog.priceAdjustmentBp, set.priceAdjustmentBp),
        eq(catalog.includeCompareAt, set.includeCompareAt),
      ),
    )
    .returning({ id: catalog.id })
  return rows.length > 0
}

export type RolloutCatalogOption = CatalogSettings & {
  id: string
  name: string
  /** The markets that sell from it, by name. */
  markets: string[]
  /** A rupee market uses it: a rollout can change its status only. */
  rupee: boolean
}

/** Every catalog, A–Z, with its settings now: what a rollout's Catalogs change picks from. */
export async function rolloutCatalogOptions(ctx: StoreContext): Promise<RolloutCatalogOption[]> {
  const [rows, markets] = await Promise.all([
    ctx.tx
      .select({
        id: catalog.id,
        name: catalog.name,
        status: catalog.status,
        priceAdjustmentBp: catalog.priceAdjustmentBp,
        includeCompareAt: catalog.includeCompareAt,
      })
      .from(catalog)
      .orderBy(asc(catalog.name), asc(catalog.id)),
    ctx.tx
      .select({ name: market.name, currency: market.currency, catalogId: market.catalogId })
      .from(market)
      .orderBy(asc(market.name)),
  ])
  return rows.map((r) => {
    const own = markets.filter((m) => m.catalogId === r.id)
    return {
      ...r,
      markets: own.map((m) => m.name),
      rupee: own.some((m) => m.currency === 'INR'),
    }
  })
}
