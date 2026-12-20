import 'server-only'
import { appEmbedSourcesForStore } from '@commerce/core/registries'
import { type ResolvedAppEmbed, resolveAppEmbeds, type Theme } from '@commerce/core/theme'
import { storeRead } from './store-cache'

/** The app embeds that are on in a theme (theme editor → Apps), of the apps the store has. */
export async function enabledEmbeds(
  storeId: string,
  appEmbeds: Theme['appEmbeds'],
): Promise<ResolvedAppEmbed[]> {
  // Manifests hold React components: charge the cache a nominal size, never walk them.
  const sources = await storeRead(
    storeId,
    'app-embed-sources',
    (tx) => appEmbedSourcesForStore(tx, storeId),
    { size: 4096 },
  )
  return resolveAppEmbeds(sources, appEmbeds).filter((e) => e.enabled)
}
