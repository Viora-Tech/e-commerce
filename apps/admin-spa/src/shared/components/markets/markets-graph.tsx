'use client'

import type { DomainView, MarketView } from '@commerce/core'
import { Earth } from '@commerce/ui/icons'
import { cn } from '@commerce/ui/lib/utils'
import Link from '@/components/layout/link'
import type { StoreDefaults } from '@/components/markets/store-defaults'
import { marketsContent } from '@/data/markets'
import { useCopy } from '@/hooks/use-copy'
import { routes } from '@/lib/routes'
import CountryFlag from './country-flag'
import MarketBadge from './market-badge'

type MarketsGraphProps = {
  /** Every market, the primary one first. */
  markets: MarketView[]
  domains: DomainView[]
  defaults: StoreDefaults
}

type Tile = { key: string; value: string; label: string; wide?: boolean }

/** A market node's height and the gap between nodes, in rem (the lines are drawn from these). */
const NODE = 3.5
const GAP = 1.5

/** One line from the middle of the defaults card to the middle of node `i` of `n` (0–100 box). */
function linkPath(i: number, n: number): string {
  const height = n * NODE + (n - 1) * GAP
  const y = ((i * (NODE + GAP) + NODE / 2) / height) * 100
  return `M 0 50 C 50 50, 50 ${y}, 100 ${y}`
}

/**
 * Markets › Graph view, as Shopify's: a dotted canvas with the "Store defaults" card (grey tiles:
 * domain and language, products and currency, discounts, then business entity, checkout,
 * shipping, returns and taxes), and a line from it to a small node per market (its name and
 * flag) that opens the market. Plain SVG for the lines; on a phone the nodes stack below.
 */
export default function MarketsGraph({ markets, domains, defaults }: MarketsGraphProps) {
  // Hooks
  const copy = useCopy(marketsContent)

  // Render logic
  const g = copy.graph
  const t = g.tiles
  const primary = markets.find((m) => m.isPrimary)
  const primaryHost = domains.find((d) => d.isPrimary)?.hostname ?? copy.choice
  const currency = primary?.currency ?? 'INR'
  const languages = (primary ? [primary.locale, ...primary.locales] : ['en'])
    .map((code) => copy.languages[code] ?? code)
    .join(', ')
  const tiles: Tile[] = [
    { key: 'domain', value: primaryHost, label: languages, wide: true },
    {
      key: 'products',
      value: g.products(defaults.productCount),
      label: `${copy.currencies[currency] ?? currency} (${currency})`,
      wide: true,
    },
    {
      key: 'discounts',
      value: g.discounts(defaults.discountCount),
      label: t.discounts,
      wide: true,
    },
    { key: 'entity', value: defaults.legalName ?? g.entityNone, label: t.entity },
    { key: 'checkout', value: g.checkout, label: t.checkout },
    { key: 'shipping', value: t.shippingValue, label: t.shipping },
    { key: 'returns', value: g.returns, label: t.returns },
    { key: 'taxes', value: g.taxes(defaults.gstRatePercent), label: t.taxes, wide: true },
  ]

  return (
    // `data-page-fill`: from md the dotted canvas takes the whole panel under the top bar, as
    // Shopify's graph view does (owner, 1 Dec 2026).
    <div
      data-page-fill
      className="flex min-h-[36rem] items-center justify-center overflow-auto rounded-xl md:min-h-0 md:flex-1 bg-[radial-gradient(var(--color-border)_0.0625rem,transparent_0.0625rem)] bg-size-[1rem_1rem] p-6 lg:p-10"
    >
      <div className="flex w-full flex-col gap-6 lg:w-auto lg:flex-row lg:items-center lg:gap-0">
        <section
          aria-labelledby="store-defaults"
          className="flex w-full max-w-[18.5rem] shrink-0 flex-col gap-1.5 rounded-2xl border bg-card p-2 shadow-sm"
        >
          <h2 id="store-defaults" className="px-1.5 pt-1 pb-1 font-semibold text-ink-strong">
            {g.defaults}
          </h2>
          <div className="grid grid-cols-2 gap-1.5">
            {tiles.map((tile) => (
              <div
                key={tile.key}
                className={cn(
                  'flex min-w-0 flex-col rounded-lg bg-muted/70 px-2.5 py-2.5',
                  tile.wide && 'col-span-2',
                )}
              >
                <span className="truncate text-body font-semibold text-ink-strong">
                  {tile.value}
                </span>
                <span className="truncate text-caption text-muted-foreground">{tile.label}</span>
              </div>
            ))}
          </div>
        </section>

        {markets.length === 0 ? (
          <p className="text-body text-muted-foreground lg:ml-10">{g.empty}</p>
        ) : (
          <div className="flex items-center">
            <svg
              aria-hidden="true"
              viewBox="0 0 100 100"
              preserveAspectRatio="none"
              className="hidden w-24 shrink-0 self-stretch text-muted-foreground/60 lg:block"
            >
              {markets.map((m, i) => (
                <path
                  key={m.id}
                  d={linkPath(i, markets.length)}
                  fill="none"
                  stroke="currentColor"
                  strokeWidth={1.25}
                  vectorEffect="non-scaling-stroke"
                />
              ))}
            </svg>
            <ul className="flex flex-col gap-6">
              {markets.map((m) => {
                // The primary market with no countries set is India.
                const codes = m.isPrimary && m.countries.length === 0 ? ['IN'] : m.countries
                return (
                  <li key={m.id}>
                    <Link
                      href={routes.markets.detail(m.id)}
                      className="flex h-14 w-[18.5rem] items-center gap-3 rounded-2xl border bg-card px-3.5 shadow-sm transition-shadow hover:shadow-card-hover focus-visible:outline-2 focus-visible:outline-ring"
                    >
                      <span className="min-w-0 flex-1 truncate font-semibold text-ink-strong">
                        {m.name}
                      </span>
                      {m.enabled ? null : <MarketBadge>{g.off}</MarketBadge>}
                      {codes.length === 1 ? (
                        <CountryFlag code={codes[0] ?? ''} />
                      ) : (
                        <Earth
                          aria-hidden="true"
                          className="size-5 shrink-0 text-muted-foreground"
                        />
                      )}
                    </Link>
                  </li>
                )
              })}
            </ul>
          </div>
        )}
      </div>
    </div>
  )
}
