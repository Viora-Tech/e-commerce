import * as SystemUI from 'expo-system-ui'
import { useEffect } from 'react'
import { Appearance, useColorScheme } from 'react-native'
import { useAppearanceState } from '@/lib/appearance-store'
import { buildPalette, type Scheme } from '@/lib/palette'
import type { AppTheme } from '@/lib/theme-context'

/**
 * Works out the look from the member's choice, the phone and the accent, and tells the native
 * parts (keyboard, system dialogs, the window behind the screens). Only ThemeProvider calls this;
 * everything else reads `useTheme()`.
 */
export function useResolvedTheme(): AppTheme {
  const { mode, accent } = useAppearanceState()
  const phone = useColorScheme()
  const scheme: Scheme = mode === 'system' ? (phone === 'dark' ? 'dark' : 'light') : mode
  const colors = buildPalette(accent, scheme)
  const { canvas } = colors

  useEffect(() => {
    Appearance.setColorScheme(mode === 'system' ? 'unspecified' : mode)
  }, [mode])

  // So a page slide or the keyboard never shows white behind the app.
  useEffect(() => {
    SystemUI.setBackgroundColorAsync(canvas).catch(() => undefined)
  }, [canvas])

  return { scheme, colors }
}
