import { DefaultTheme, ThemeProvider as NavigationTheme } from 'expo-router'
import { vars } from 'nativewind'
import type { ReactNode } from 'react'
import { View } from 'react-native'
import { useResolvedTheme } from '@/hooks/use-resolved-theme'
import { paletteVars } from '@/lib/palette'
import { ThemeContext } from '@/lib/theme-context'

type ThemeProviderProps = { children: ReactNode }

/**
 * The one place the app's look is decided: the phone's light or dark (or the member's choice on
 * the Store tab) and the accent from the admin. It feeds the Tailwind classes (CSS variables),
 * `useTheme()`, the navigator, and the native parts: window, keyboard and system dialogs.
 */
export default function ThemeProvider({ children }: ThemeProviderProps) {
  // Hooks
  const theme = useResolvedTheme()

  // Render logic
  const { scheme, colors } = theme
  const navigation = {
    ...DefaultTheme,
    dark: scheme === 'dark',
    colors: {
      ...DefaultTheme.colors,
      primary: colors.accent,
      background: colors.canvas,
      card: colors.surface,
      text: colors.ink,
      border: colors.line,
    },
  }
  const root = [{ flex: 1, backgroundColor: colors.canvas }, vars(paletteVars(colors))]

  return (
    <ThemeContext.Provider value={theme}>
      <NavigationTheme value={navigation}>
        <View style={root}>{children}</View>
      </NavigationTheme>
    </ThemeContext.Provider>
  )
}
