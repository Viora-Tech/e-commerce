/** SOURCE OF TRUTH: the app a block comes from — WHAT: a block type's app (`emi-pay-later/EmiOffers` → EMI & offers) and its glyph, for the badge in Layers and the settings head / WHY: the Puck config names owners only for installed apps, while a placed block of an app that is off must still say whose it is */
import type { EditorGlyph } from '@commerce/ui/icons'
import { APP_BLOCK_SOURCES } from '../../../../commerce.blocks.config'

type BlockApp = { id: string; name: string; icon: string | null }

/** Our own blocks shipped the app way (`core/PreorderCountdown`): no app to name or open. */
const BUILT_IN = 'core'

/** The app a block type comes from; null for the theme's own blocks and the built-in ones. */
export function blockApp(type: string): BlockApp | null {
  const appId = type.includes('/') ? type.split('/')[0] : null
  if (!appId || appId === BUILT_IN) return null
  const source = APP_BLOCK_SOURCES.find((s) => s.id === appId)
  return source ? { id: source.id, name: source.name, icon: source.icon ?? null } : null
}

/** What an app block is about, from words in its type, first match wins. */
const APP_GLYPHS: [RegExp, EditorGlyph][] = [
  [/delivery/i, 'delivery'],
  [/emi|payment/i, 'payment'],
  [/notify|signup/i, 'send'],
  [/review/i, 'rating'],
]

/** The glyph of an app block's row in Layers. */
export const appBlockGlyph = (type: string): EditorGlyph =>
  APP_GLYPHS.find(([words]) => words.test(type.split('/')[1] ?? ''))?.[1] ?? 'shapes'
