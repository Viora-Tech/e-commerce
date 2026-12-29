'use client'

import {
  formatMarketMinor,
  lowestPresentment,
  type MarketPricing,
  presentmentCompareAtMinor,
  presentmentMinor,
} from '@commerce/money'
import { priceContent as copy } from '../data/price'
import { useFormatPaise, useFormatSaving, useMarketPricing } from '../money-format'

// Port of snippets/price.liquid, as Figma Store / Price (691:85138): the price (in the sale
// colour when discounted), the MRP struck through and the saving in rupees.
export default function Price({
  pricePaise,
  mrpPaise,
  percentBadge = false,
  showSaving = true,
  variantId,
  variants,
  showFrom = true,
  lowest30dPaise,
}: {
  /** Null: the merchant listed the item before setting a price (#913). */
  pricePaise: number | null
  mrpPaise: number | null
  /** The product page's "−17%" tag after the saving. */
  percentBadge?: boolean | undefined
  /** "Save ₹N" after the MRP; the product page's `showSaving` setting can turn it off. */
  showSaving?: boolean | undefined
  /** The variant priced: a market catalog's fixed price for it wins (Markets › Catalogs). */
  variantId?: string | null | undefined
  /**
   * A card's priced variants when it has several: it reads "From" the lowest as this market
   * shows it (a fixed catalog price, else converted) when their prices differ.
   */
  variants?: readonly { id: string; pricePaise: number }[] | undefined
  /** Off: the lowest price alone, without the word. */
  showFrom?: boolean | undefined
  /**
   * The variant's lowest price in the 30 days before its sale price began, set only while the
   * store shows it (Preferences > Sale prices): a line under a rupee sale price. A market price
   * (converted or a catalog's) has no such history, so it never shows there.
   */
  lowest30dPaise?: number | null | undefined
}) {
  // Hooks
  const formatPaise = useFormatPaise()
  const formatSaving = useFormatSaving()
  const pricing = useMarketPricing()

  // Early returns
  if (pricePaise == null) {
    return (
      <div className="price">
        <span className="price__current">{copy.comingSoon}</span>
      </div>
    )
  }

  // Render logic
  const lowest = variants ? lowestPresentment(variants, pricing) : null
  const shownPaise = lowest?.pricePaise ?? pricePaise
  const shownId = lowest?.id ?? variantId ?? undefined
  // In a market the catalog decides the compare-at price (its fixed one beside a fixed price,
  // none when "Include compare-at price" is off). The card's MRP is its cheapest rupee price's,
  // so it shows only while that is the price shown.
  const sameRow = shownPaise === pricePaise
  const marketCompare =
    pricing && sameRow ? presentmentCompareAtMinor(mrpPaise, pricePaise, pricing, shownId) : null
  const marketPrice =
    pricing && marketCompare !== null ? priceMinorOf(pricing, pricePaise, shownId) : null
  const onSale = pricing
    ? marketCompare !== null
    : sameRow && mrpPaise != null && mrpPaise > pricePaise
  const current = formatPaise(shownPaise, shownId)

  return (
    <div className={`price${onSale ? ' price--on-sale' : ''}`}>
      <span className="price__current">
        {lowest?.varies && showFrom ? copy.from(current) : current}
      </span>
      {onSale ? (
        <>
          <span className="price__compare">
            <s>
              {pricing && marketCompare !== null
                ? formatMarketMinor(marketCompare, pricing)
                : formatPaise(mrpPaise ?? 0)}
            </s>
          </span>
          {showSaving ? (
            <span className="price__save">
              {copy.save(
                pricing && marketCompare !== null && marketPrice !== null
                  ? formatMarketMinor(marketCompare - marketPrice, pricing)
                  : formatSaving(mrpPaise ?? 0, pricePaise),
              )}
            </span>
          ) : null}
          {percentBadge ? (
            <span className="badge badge--sale price__badge">
              {`−${
                marketCompare !== null && marketPrice !== null
                  ? Math.round((1 - marketPrice / marketCompare) * 100)
                  : Math.round((1 - pricePaise / (mrpPaise ?? pricePaise)) * 100)
              }%`}
            </span>
          ) : null}
          {lowest30dPaise != null && !pricing ? (
            <span className="price__lowest">{copy.lowest30Days(formatPaise(lowest30dPaise))}</span>
          ) : null}
        </>
      ) : null}
    </div>
  )
}

/** One unit's price in the market's minor units: its fixed catalog price, else converted. */
function priceMinorOf(pricing: MarketPricing, paise: number, variantId?: string): number {
  return presentmentMinor(paise, pricing, variantId)
}
