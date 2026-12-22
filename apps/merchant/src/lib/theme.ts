import type { TextStyle, ViewStyle } from 'react-native'
import type { Palette } from './palette'

/**
 * Shadows from the Figma V2 cards. React Native reads `boxShadow` lengths as density independent
 * points (not CSS px) and has no rem, so the numbers below are dp: 12 / 30 is 0.75rem / 1.875rem
 * in the design. In dark mode the `rim` colour draws the thin light edge that keeps a card apart
 * from the page.
 */
export function cardShadow(c: Palette): ViewStyle {
  return {
    boxShadow: [
      { offsetX: 0, offsetY: 12, blurRadius: 30, spreadDistance: -6, color: c.shadow },
      { offsetX: 0, offsetY: 1, blurRadius: 2, spreadDistance: 0, color: c['shadow-near'] },
      { offsetX: 0, offsetY: 0, blurRadius: 0, spreadDistance: 1, color: c.rim },
    ],
  }
}

/** Smaller things that sit on the page: filter pills, round buttons, edge labels. */
export function pillShadow(c: Palette): ViewStyle {
  return {
    boxShadow: [
      { offsetX: 0, offsetY: 4, blurRadius: 10, spreadDistance: 0, color: c['shadow-near'] },
      { offsetX: 0, offsetY: 0, blurRadius: 0, spreadDistance: 1, color: c.rim },
    ],
  }
}

export function barShadow(c: Palette): ViewStyle {
  return {
    boxShadow: [
      { offsetX: 0, offsetY: 12, blurRadius: 30, spreadDistance: -8, color: 'rgba(0,0,0,0.3)' },
      { offsetX: 0, offsetY: 0, blurRadius: 0, spreadDistance: 1, color: c.rim },
    ],
  }
}

/** Icon stroke in the V2 set. */
export const ICON_STROKE = 1.75

/**
 * Figures of equal width (Geist's `tnum`), so prices and counts line up in a column and a number
 * counting up does not shake. Codes and plain words keep the normal spacing.
 */
export const TABULAR: TextStyle = { fontVariant: ['tabular-nums'] }
