import { useIsFocused } from 'expo-router'
import { StatusBar } from 'expo-status-bar'
import { vars } from 'nativewind'
import type { ReactNode } from 'react'
import { View } from 'react-native'
import { useNightTheme } from '@/hooks/use-night-theme'
import { paletteVars } from '@/lib/palette'
import { ThemeContext } from '@/lib/theme-context'

type NightPageProps = { children: ReactNode }

/** A page that is black in light mode too (Figma V2 "Live view"), with the same accent. */
export default function NightPage({ children }: NightPageProps) {
  // Hooks
  const theme = useNightTheme()
  // A page opened on top of this one keeps its own clock colour.
  const focused = useIsFocused()

  // Render logic
  const { colors } = theme
  const root = [{ flex: 1, backgroundColor: colors.canvas }, vars(paletteVars(colors))]

  return (
    <ThemeContext.Provider value={theme}>
      {focused ? <StatusBar style="light" /> : null}
      <View style={root}>{children}</View>
    </ThemeContext.Provider>
  )
}
