/** `requestCatalogId` (apps/storefront lib/market-catalog.ts) for one market, without Next. */
import { storeMarketCatalogs } from '../../../../packages/core/src/markets/catalog-storefront'

export async function requestCatalogIdFor(tx: any, marketId: string): Promise<string | null> {
  const found = (await storeMarketCatalogs(tx)).get(marketId) ?? null
  return found?.chosen ? found.catalogId : null
}
