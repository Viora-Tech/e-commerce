import type { CatalogSummary, MarketShippingCoverage, MarketView } from '@commerce/core'
import {
  BadgePercent,
  Coins,
  Layers,
  LinkIcon,
  ReturnRequest,
  ShieldCheck,
  ShoppingCart,
  Store,
  Truck,
} from '@commerce/ui/icons'
import type { marketsContent } from '@/data/markets'
import { routes } from '@/lib/routes'
import type { MarketPart } from './market-dialog'
import { adjustmentText } from './market-overrides'
import type { MarketSetting, MarketSettingMenuItem } from './market-setting-row'

type Copy = typeof marketsContent

type MarketSettingsInput = {
  market: MarketView
  /** The primary market: what every other market inherits. */
  primary: MarketView
  catalog: CatalogSummary | null
  primaryHost: string
  copy: Copy
  /** Opens a part of the market dialog; null for a member who cannot change markets. */
  onOpen: ((part: MarketPart) => void) | null
  /** Which of its countries checkout can charge shipping to; null when it could not be read. */
  coverage: MarketShippingCoverage | null
  /** Country names for the shipping row ("United Arab Emirates"). */
  regionName: (code: string) => string
  /** Every catalog, for the Catalogs ⊕ menu; leave out for no menu. */
  catalogs?: CatalogSummary[] | undefined
  /** Puts this market on a catalog (the Catalogs ⊕ menu); null for a member who cannot. */
  onUseCatalog?: ((catalogId: string) => void) | null | undefined
}

/** Countries named before "and N more". */
const SHOWN = 2

/** The Shipping row's value: its zones and where it ships, or where it cannot ship yet. */
function shippingText(
  countries: string[],
  coverage: MarketShippingCoverage | null,
  regionName: (code: string) => string,
  copy: Copy,
): string {
  const p = copy.page
  const listOf = (codes: string[]) => {
    const names = codes.map(regionName)
    const shown = names.slice(0, SHOWN).join(', ')
    return names.length > SHOWN ? copy.moreCountries(shown, names.length - SHOWN) : shown
  }
  if (!coverage) return p.shippingUnknown
  if (coverage.uncovered.length > 0) return p.shippingNone(listOf(coverage.uncovered))
  return p.shippingTo(coverage.zoneNames.join(', '), listOf(countries))
}

/** Languages as names: "English, Arabic". */
export function languagesText(m: Pick<MarketView, 'locale' | 'locales'>, copy: Copy): string {
  return [m.locale, ...m.locales].map((l) => copy.languages[l] ?? l).join(', ')
}

/** "UAE dirham (AED)". */
export function currencyText(code: string, copy: Copy): string {
  return `${copy.currencies[code] ?? code} (${code})`
}

/**
 * The rows of Shopify's market page, in its order: Currency, Catalogs, Discounts, Domain /
 * language, Taxes and duties, Shipping, Returns and cancellations, Online Store, Checkout and
 * accounts.
 * A row is Customized when this market changes it from the primary market. Discounts, returns,
 * the theme and checkout are the store's for every market here: they link to their own pages.
 */
export function marketSettings({
  market,
  primary,
  catalog,
  primaryHost,
  copy,
  onOpen,
  coverage,
  regionName,
  catalogs,
  onUseCatalog,
}: MarketSettingsInput): MarketSetting[] {
  const p = copy.page
  const own = !market.isPrimary
  const open = (part: MarketPart) => (onOpen ? () => onOpen(part) : undefined)
  const pricesCustomized =
    own &&
    (market.currency !== primary.currency ||
      market.priceAdjustmentBp !== 0 ||
      market.rounding !== 'none' ||
      market.manualRate !== null)
  const currencyValue = pricesCustomized
    ? copy.hub.prices(
        currencyText(market.currency, copy),
        market.priceAdjustmentBp === 0
          ? ''
          : copy.hub.adjustment(adjustmentText(market.priceAdjustmentBp)),
        market.rounding === 'none' ? '' : (copy.dialog.pricing.roundings[market.rounding] ?? ''),
      )
    : currencyText(primary.currency, copy)
  const address = market.subfolder
    ? `${primaryHost}/${market.subfolder}`
    : (market.hostname ?? primaryHost)
  const domainCustomized =
    own &&
    (Boolean(market.subfolder || market.hostname) ||
      languagesText(market, copy) !== languagesText(primary, copy))
  const m = p.menu
  const countries = market.isPrimary && market.countries.length === 0 ? ['IN'] : market.countries
  // Shopify's ⊕ menus, for a member who can change markets, on a market that is not the store's.
  const menus = own && onOpen !== null
  const catalogMenu: MarketSettingMenuItem[] | undefined =
    menus && catalogs
      ? [
          ...(onUseCatalog
            ? catalogs.map((c) => ({
                key: c.id,
                label: m.useCatalog(c.name),
                icon: Layers,
                onSelect: () => onUseCatalog(c.id),
              }))
            : []),
          {
            key: 'create',
            label: m.createCatalog,
            href: routes.catalogs.new({ market: market.id }),
          },
        ]
      : undefined
  const catalogValue = catalog
    ? copy.hub.catalogOf(
        catalog.name,
        catalog.scope === 'all'
          ? copy.hub.catalogAllProducts
          : copy.hub.catalogProducts(catalog.productCount),
      )
    : p.catalogAll
  return [
    {
      key: 'currency',
      icon: Coins,
      label: p.rows.currency,
      value: currencyValue,
      customized: pricesCustomized,
      onOpen: own ? open('prices') : undefined,
    },
    {
      key: 'catalogs',
      icon: Layers,
      label: p.rows.catalogs,
      value:
        catalog?.status === 'draft' ? `${catalogValue} · ${copy.hub.catalogDraft}` : catalogValue,
      customized: catalog !== null,
      href: catalog ? routes.catalogs.detail(catalog.id) : routes.catalogs.list(),
      menu: catalogMenu,
    },
    {
      key: 'discounts',
      icon: BadgePercent,
      label: p.rows.discounts,
      value: p.discountsAll,
      customized: false,
      href: routes.discounts.list(),
      menu: menus
        ? [{ key: 'create', label: m.createDiscount, href: routes.discounts.new() }]
        : undefined,
    },
    {
      key: 'domain',
      icon: LinkIcon,
      label: p.rows.domain,
      value: `${address} · ${languagesText(market, copy)}`,
      customized: domainCustomized,
      onOpen: open(own ? 'domain' : 'languages'),
    },
    {
      key: 'taxes',
      icon: ShieldCheck,
      label: p.rows.taxes,
      value: own ? p.duties[market.duties] : p.collectingGst,
      customized: own && market.duties === 'ddp',
      onOpen: own ? open('taxes') : undefined,
      href: own ? undefined : routes.settings.taxes(),
    },
    {
      key: 'shipping',
      icon: Truck,
      label: p.shipping,
      value: shippingText(countries, coverage, regionName, copy),
      customized: false,
      href: routes.settings.shipping(),
      menu: menus
        ? [
            {
              key: 'add',
              label: m.addShipping,
              href: routes.settings.newShippingZoneFor(market.name, countries),
            },
          ]
        : undefined,
    },
    {
      key: 'returns',
      icon: ReturnRequest,
      label: p.rows.returns,
      value: p.returns,
      customized: false,
      href: routes.settings.returns(),
      menu: menus
        ? [{ key: 'rules', label: m.returnRules, href: routes.settings.returns() }]
        : undefined,
    },
    {
      key: 'onlineStore',
      icon: Store,
      label: p.rows.onlineStore,
      value: p.onlineStore,
      customized: false,
      href: routes.onlineStore.themes(),
      fixed: true,
    },
    {
      key: 'checkout',
      icon: ShoppingCart,
      label: p.rows.checkout,
      value: p.checkout,
      customized: false,
      href: routes.settings.checkout(),
      fixed: true,
    },
  ]
}
