import type { EditorGlyph } from '@commerce/ui/icons'

/** Split out of `customize-app-blocks.ts` so a row icon does not load every app's blocks. */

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
