/**
 * What the Markets pages read before they render: the same calls the Next server pages make
 * (apps/admin/src/app/(admin)/markets/** and their load.ts files), as React-free query options.
 */
import type { StoreDefaults } from '@/components/markets/store-defaults'
import type { RolloutPageData } from '@/components/rollouts/rollout-page-data'
import { api } from '@/lib/api-client'
import { orGone } from './load-guards'
import { queryKeys } from './query-keys'

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

/** A well-formed market id (anything else is a 404 without asking the API). */
export const isMarketId = (id: string) => UUID.test(id)

async function orNull<T>(read: Promise<T>): Promise<T | null> {
  try {
    return await read
  } catch {
    return null
  }
}

/**
 * The Markets home and the New market page (the Next `markets/load.ts`): markets, domains,
 * catalogs and the store defaults. Each extra part is read with its own permission; a member
 * who cannot see one gets null and the card says less.
 */
export function marketsHomeQuery() {
  return {
    queryKey: queryKeys.markets.home,
    queryFn: async () => {
      const [
        markets,
        domains,
        catalogs,
        products,
        discounts,
        taxes,
        settings,
        shipping,
        suggested,
      ] = await Promise.all([
        api.markets.list(undefined),
        api.domains.list(undefined),
        orNull(api.catalogs.list(undefined)),
        orNull(api.products.stats(undefined)),
        orNull(api.discounts.stats(undefined)),
        orNull(api.taxes.get(undefined)),
        orNull(api.markets.settings(undefined)),
        orNull(api.markets.listShipping(undefined)),
        orNull(api.markets.suggestions(undefined)),
      ])
      const defaults: StoreDefaults = {
        productCount: products ? Number(products.active) : null,
        discountCount: discounts ? Number(discounts.active) : null,
        legalName: taxes?.form.legalName.trim() || null,
        gstRatePercent: taxes ? Number(taxes.form.gstRatePercent) : null,
      }
      return {
        markets,
        domains,
        catalogs: catalogs ?? [],
        defaults,
        suggestMarket: settings?.suggestMarket ?? true,
        /** Countries shoppers came from that no market sells to yet (the list's suggestions). */
        suggested: suggested ?? [],
        /** Countries without shipping, by market id; empty when it could not be read. */
        unshipped: Object.fromEntries(
          (shipping ?? []).map((c) => [c.marketId, c.uncovered.length]),
        ),
      }
    },
  }
}

/** One market's page: every market, domains, catalogs and its shipping coverage. */
export function marketDetailQuery(id: string) {
  return {
    queryKey: queryKeys.markets.detail(id),
    queryFn: async () => {
      const [markets, domains, catalogs, shipping] = await Promise.all([
        api.markets.list(undefined),
        api.domains.list(undefined),
        api.catalogs.list(undefined),
        // The Shipping card only: a failed read leaves the card out, not the page.
        api.markets.listShipping(undefined).catch(() => null),
      ])
      const market = markets.find((m) => m.id === id) ?? null
      const catalog = catalogs.find((c) => c.id === market?.catalogId) ?? null
      const coverage = shipping?.find((c) => c.marketId === id) ?? null
      return { markets, domains, market, catalog, catalogs, coverage }
    },
  }
}

/** The Catalogs list, with the catalogs a live rollout changes. */
export function catalogsQuery() {
  return {
    queryKey: queryKeys.markets.catalogs,
    queryFn: async () => {
      const [catalogs, rollouts] = await Promise.all([
        api.catalogs.list(undefined),
        // The Rollouts column: a member without Rollouts access sees it empty, not an error page.
        api.rollouts.list({ statuses: ['scheduled', 'active', 'paused'] }).catch(() => []),
      ])
      const rolloutCatalogIds = [
        ...new Set(
          rollouts.flatMap((r) =>
            r.changes.flatMap((c) => (c.kind === 'catalog' ? [c.catalogId] : [])),
          ),
        ),
      ]
      return { catalogs, rolloutCatalogIds }
    },
  }
}

/** What the catalog page picks from (the Next `catalogs/load.ts`): markets and every catalog. */
export function catalogPageQuery() {
  return {
    queryKey: queryKeys.markets.catalogPage,
    queryFn: async () => {
      const [markets, catalogs] = await Promise.all([
        api.markets.list(undefined),
        api.catalogs.list(undefined),
      ])
      return { markets, catalogs }
    },
  }
}

/** One catalog; null when missing (another store's, or a malformed id). */
export function catalogQuery(id: string) {
  return {
    queryKey: queryKeys.markets.catalog(id),
    queryFn: async () => (await api.catalogs.get({ id }).catch(orGone)) ?? null,
  }
}

/** The Rollouts list. */
export function rolloutsQuery() {
  return {
    queryKey: queryKeys.markets.rollouts,
    queryFn: () =>
      api.rollouts.list({ statuses: ['active', 'paused', 'scheduled', 'draft', 'ended'] }),
  }
}

/**
 * What the rollout page picks from (the Next `rollouts/load.ts`): the theme library, the
 * checkout as it is now (needs Settings: read), markets, catalogs and the timeline strip.
 */
export function rolloutPageQuery() {
  return {
    queryKey: queryKeys.markets.rolloutPage,
    queryFn: async (): Promise<RolloutPageData> => {
      const [themes, checkout, markets, catalogs, rollouts] = await Promise.all([
        api.rollouts.listThemes(undefined),
        api.checkoutSettings.get(undefined).catch(() => null),
        api.rollouts.listMarkets(undefined),
        api.rollouts.listCatalogs(undefined),
        api.rollouts.list({ statuses: [] }),
      ])
      return {
        themes,
        checkout: checkout
          ? {
              branding: checkout.settings.branding,
              orderNotes: checkout.settings.orderNotes,
              storeName: checkout.storeName,
            }
          : null,
        markets,
        catalogs,
        // Archived rollouts are kept for the record only; the strip shows the rest with a start.
        timeline: rollouts.flatMap((r) =>
          r.startsAt && r.status !== 'archived'
            ? [
                {
                  id: r.id,
                  name: r.name,
                  kind: r.kind,
                  status: r.status,
                  startsAt: r.startedAt ?? r.startsAt,
                  endsAt: r.endedAt ?? (r.kind === 'event' ? r.endsAt : null),
                },
              ]
            : [],
        ),
      }
    },
  }
}

/** One rollout and, for an A/B test, its numbers per arm; null when missing. */
export function rolloutQuery(id: string) {
  return {
    queryKey: queryKeys.markets.rollout(id),
    queryFn: async () => {
      const rollout = await api.rollouts.get({ id }).catch(orGone)
      if (!rollout) return null
      // An A/B test's numbers per arm; null for a rollout without a test.
      const results = rollout.audience ? await api.rollouts.results({ id }) : null
      return { rollout, results }
    },
  }
}
