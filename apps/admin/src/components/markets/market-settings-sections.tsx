'use client'

import DataCard from '@/components/layout/data-card'
import EmptyState from '@/components/layout/empty-state'
import { marketsContent } from '@/data/markets'
import { useCopy } from '@/hooks/use-copy'
import MarketSettingRow, { type MarketSetting } from './market-setting-row'

type MarketSettingsSectionsProps = {
  /** Every setting, in Shopify's order; each lands in Customized or Inherited. */
  settings: MarketSetting[]
}

/**
 * Shopify's two settings blocks on a market page: Customized (what this market changes, in a
 * card, or "Create unique configurations…" while empty), then Inherited (what it takes from the
 * store, a bare list under its heading).
 */
export default function MarketSettingsSections({ settings }: MarketSettingsSectionsProps) {
  // Hooks
  const copy = useCopy(marketsContent)

  // Render logic
  const p = copy.page
  const customized = settings.filter((s) => s.customized)
  const inherited = settings.filter((s) => !s.customized)

  return (
    <>
      <DataCard title={p.customized} flush={customized.length > 0}>
        {customized.length === 0 ? (
          <EmptyState variant="inline" body={p.customizedEmpty} />
        ) : (
          <ul className="flex flex-col divide-y divide-border px-2">
            {customized.map((s) => (
              <MarketSettingRow key={s.key} setting={s} actionLabel={p.open(s.label)} />
            ))}
          </ul>
        )}
      </DataCard>
      {inherited.length > 0 ? (
        <section className="flex flex-col gap-2">
          <h2 className="text-card-title text-ink-strong">{p.inherited}</h2>
          <ul className="flex flex-col">
            {inherited.map((s) => (
              <MarketSettingRow
                key={s.key}
                setting={s}
                actionLabel={s.onOpen ? p.customize(s.label) : s.label}
              />
            ))}
          </ul>
        </section>
      ) : null}
    </>
  )
}
