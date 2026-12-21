import 'server-only'
import { mainThemeId } from '@commerce/core'
import { abThemeId } from './rollout-ab'
import { storeRead } from './store-cache'

/**
 * The theme this visitor sees live, cached per store version: the live theme, or an A/B
 * rollout's Treatment theme for a visitor in that arm (`rollout-ab.ts`).
 */
export async function liveThemeId(storeId: string): Promise<string | null> {
  return (await abThemeId(storeId)) ?? storeRead(storeId, 'main-theme', (tx) => mainThemeId(tx))
}
