/** SOURCE OF TRUTH: the theme editor's app embeds — WHAT: the embeds the store's installed apps offer, from the client-safe block sources / WHY: the editor runs in the browser and cannot load real plugin manifests */
import {
  type AppEmbedSource,
  appEmbedSources,
  resolveAppEmbeds,
  type Theme,
} from '@commerce/core/theme'
import { APP_BLOCK_SOURCES } from '../../../../../commerce.blocks.config'

/** The embeds of the apps this store has installed, in app order. */
export function editorAppEmbedSources(installed: ReadonlySet<string>): AppEmbedSource[] {
  return appEmbedSources(
    APP_BLOCK_SOURCES.map((s) => ({ id: s.id, name: s.name, storefront: { embeds: s.embeds } })),
    installed,
  )
}

/** The icon name (`appIcon`) of the app an embed comes from, as its App Store tile shows. */
export function appEmbedIconName(appId: string): string | undefined {
  return APP_BLOCK_SOURCES.find((s) => s.id === appId)?.icon
}

/**
 * Whether two theme settings documents say the same: an app embed one has and the other lacks
 * counts as the same when it only repeats the embed's defaults (switched on, then off again).
 */
export function sameThemeSettings(a: Theme, b: Theme, installed: readonly string[]): boolean {
  const sources = editorAppEmbedSources(new Set(installed))
  const strip = (t: Theme, other: Theme): Theme => {
    const appEmbeds = { ...t.appEmbeds }
    for (const source of sources) {
      const type = source.embed.type
      const entry = appEmbeds[type]
      if (!entry || other.appEmbeds[type]) continue
      const [unset] = resolveAppEmbeds([source], {})
      const [set] = resolveAppEmbeds([source], { [type]: entry })
      if (JSON.stringify(set) === JSON.stringify(unset)) delete appEmbeds[type]
    }
    return { ...t, appEmbeds }
  }
  return JSON.stringify(strip(a, b)) === JSON.stringify(strip(b, a))
}
