import { useAppearanceState } from '@/lib/appearance-store'
import { buildPalette } from '@/lib/palette'
import type { AppTheme } from '@/lib/theme-context'

/** The dark look with the member's accent, whatever the app itself is in (components/night-page.tsx). */
export function useNightTheme(): AppTheme {
  const { accent } = useAppearanceState()
  return { scheme: 'dark', colors: buildPalette(accent, 'dark') }
}
