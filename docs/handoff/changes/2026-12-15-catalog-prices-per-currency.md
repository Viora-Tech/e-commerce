# Catalog prices: one price per currency (15 Dec 2026)

Markets › Catalogs had one "Set prices in" currency. A fixed price is used only in a market of its
own currency, so an AUD override did nothing for the USD, EUR or AED markets of the same catalog,
and saving the form relabelled every price to the first market's currency.

- **Price overrides** show one box per currency the catalog's markets sell in (the rupee aside) for
  each variant. An empty box keeps that market's converted price with the adjustment. "Set prices
  in" is gone. With one currency the row looks as before.
- **Products** has a price and a compare-at column for each currency.
- **Export / Import**: one row per variant and currency; Import follows the Currency column (blank
  is fine when the catalog has one currency).
- Prices in a currency no market of the catalog uses stay saved with their compare-at prices; a
  line under the overrides says how many. Saving with a rupee market picked no longer removes the
  prices abroad.
- A variant archived after it got a fixed price no longer blocks saving the catalog.

Migration `0299_catalog_price_per_currency`: the unique key on `catalog_price` goes from (catalog,
variant) to (catalog, variant, currency). No row changes; an older build still reads and writes.
Undoing it needs the older key, which only fits while no variant has two currencies.

The storefront needed no change: `catalog-storefront.ts` already picks prices by market currency.
