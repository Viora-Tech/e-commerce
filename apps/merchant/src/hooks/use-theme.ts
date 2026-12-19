import { useContext } from 'react'
import { type AppTheme, ThemeContext } from '@/lib/theme-context'

/**
 * The app's colours now (light or dark, with the member's accent) for what classes cannot reach:
 * icons, SVG, shadows, spinners and Reanimated styles. Everything else uses the Tailwind classes.
 */
export function useTheme(): AppTheme {
  return useContext(ThemeContext)
}
