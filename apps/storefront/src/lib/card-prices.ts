/** The cheapest variant with a price. Null when none has one yet (#913). */
export function cheapestPriced<T extends { pricePaise: number | null }>(
  vs: readonly T[],
): (T & { pricePaise: number }) | null {
  let best: (T & { pricePaise: number }) | null = null
  for (const v of vs) {
    const price = v.pricePaise
    if (price != null && (best === null || price < best.pricePaise))
      best = { ...v, pricePaise: price }
  }
  return best
}

/**
 * What a card shows as its price: the cheapest variant a shopper can buy today (from stock or as
 * a pre-order), never a cheaper one that is sold out. When nothing sells, every variant counts.
 * `variantPrices` is set when the product has several variants: the card reads "From" the lowest
 * as the shopper's market shows it (Markets › Catalogs).
 */
export function cardPrices<
  T extends { id: string; pricePaise: number | null; mrpPaise: number | null },
>(
  vs: readonly T[],
  sells: (v: T) => boolean,
): {
  pricePaise: number | null
  mrpPaise: number | null
  variantPrices: { id: string; pricePaise: number }[] | undefined
} {
  const priced = vs.filter((v) => v.pricePaise != null)
  const selling = priced.filter(sells)
  const shown = selling.length > 0 ? selling : priced
  const cheapest = cheapestPriced(shown)
  return {
    pricePaise: cheapest?.pricePaise ?? null,
    mrpPaise: cheapest?.mrpPaise ?? null,
    variantPrices:
      priced.length > 1
        ? shown.flatMap((v) =>
            v.pricePaise == null ? [] : [{ id: v.id, pricePaise: v.pricePaise }],
          )
        : undefined,
  }
}
