'use client'

import { marketsContent } from '@/data/markets'
import { useCopy } from '@/hooks/use-copy'
import MarketSettingRow, { type MarketSetting } from './market-setting-row'
import MarketsSection from './markets-section'

type MarketSettingsSectionsProps = {
  /** Every setting, in Shopify's order; each lands in Customized or Inherited. */
  settings: MarketSetting[]
}

/**
 * Shopify's two settings blocks on a market page, each heading above its block: Customized (what
 * this market changes, in a card, or "Create unique configurations…" while empty), then Inherited
 * (what it takes from the store, a bare list).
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
      <MarketsSection title={p.customized}>
        {customized.length === 0 ? (
          <p className="px-3 py-3 text-body text-muted-foreground">{p.customizedEmpty}</p>
        ) : (
          <ul className="flex flex-col divide-y divide-border p-1">
            {customized.map((s) => (
              <MarketSettingRow key={s.key} setting={s} actionLabel={p.open(s.label)} />
            ))}
          </ul>
        )}
      </MarketsSection>
      {inherited.length > 0 ? (
        <MarketsSection title={p.inherited} card={false}>
          <ul className="flex flex-col">
            {inherited.map((s) => (
              <MarketSettingRow
                key={s.key}
                setting={s}
                actionLabel={s.onOpen || (s.href && !s.fixed) ? p.customize(s.label) : s.label}
              />
            ))}
          </ul>
        </MarketsSection>
      ) : null}
    </>
  )
}
