import type { ViewStyle } from 'react-native'

/**
 * Shadows from the Figma premium cards. React Native reads `boxShadow` lengths as density
 * independent points (not CSS px) and has no rem, so the numbers below are dp: 10 / 30 / -6 is
 * 0.625rem / 1.875rem / -0.375rem in the design.
 */
export const cardShadow: ViewStyle = {
  boxShadow: [
    { offsetX: 0, offsetY: 10, blurRadius: 30, spreadDistance: -6, color: 'rgba(18,18,13,0.05)' },
    { offsetX: 0, offsetY: 1, blurRadius: 1, spreadDistance: 0, color: '#ffffff', inset: true },
  ],
}

export const barShadow: ViewStyle = {
  boxShadow: [
    { offsetX: 0, offsetY: 12, blurRadius: 30, spreadDistance: -8, color: 'rgba(0,0,0,0.18)' },
  ],
}

/** Icon stroke in the premium set: thin lines. */
export const ICON_STROKE = 1.5

export const colors = {
  canvas: '#f2f2ef',
  ink: '#111111',
  muted: '#6b6b6b',
  faint: '#a3a3a3',
  white: '#ffffff',
  /** Tab icons not open, on the dark bar. */
  barIcon: '#d4d4d4',
  ok: '#15803d',
  bad: '#b91c1c',
  /** The short glow behind a new order arriving at the top of the list (dot-ok green, faint). */
  fresh: 'rgba(34,197,94,0.12)',
} as const
