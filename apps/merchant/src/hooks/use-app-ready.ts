import {
  Geist_400Regular,
  Geist_500Medium,
  Geist_600SemiBold,
  Geist_700Bold,
  useFonts,
} from '@expo-google-fonts/geist'
import * as SplashScreen from 'expo-splash-screen'
import { useEffect } from 'react'
import { useAuth } from '@/hooks/use-auth'
import { loadAppearance, useAppearanceState } from '@/lib/appearance-store'
import { loadLocale } from '@/lib/locale'

/**
 * True once the app can paint its first screen: the fonts, the saved tokens and the saved look
 * are read. The splash stays up until then, so nothing flashes.
 */
export function useAppReady(): boolean {
  const { status } = useAuth()
  const { loaded: lookLoaded } = useAppearanceState()
  const [fontsLoaded] = useFonts({
    Geist_400Regular,
    Geist_500Medium,
    Geist_600SemiBold,
    Geist_700Bold,
  })
  const ready = fontsLoaded && lookLoaded && status !== 'loading'

  useEffect(() => {
    loadLocale().catch(() => undefined)
    loadAppearance().catch(() => undefined)
  }, [])

  useEffect(() => {
    if (ready) SplashScreen.hideAsync().catch(() => undefined)
  }, [ready])

  return ready
}
