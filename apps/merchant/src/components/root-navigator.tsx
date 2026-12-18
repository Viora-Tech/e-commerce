import {
  Geist_400Regular,
  Geist_500Medium,
  Geist_600SemiBold,
  Geist_700Bold,
  useFonts,
} from '@expo-google-fonts/geist'
import { Stack } from 'expo-router'
import * as SplashScreen from 'expo-splash-screen'
import { StatusBar } from 'expo-status-bar'
import { useEffect } from 'react'
import { useReducedMotion } from 'react-native-reanimated'
import { useAuth } from '@/hooks/use-auth'
import { loadLocale } from '@/lib/locale'
import { colors } from '@/lib/theme'

const BASE = { headerShown: false, contentStyle: { backgroundColor: colors.canvas } }
/** Pages slide in from the right and back out on back (the swipe-back gesture follows). */
const SCREEN_OPTIONS = { ...BASE, animation: 'slide_from_right' } as const
/** Reduced motion: a plain cross-fade instead of the slide. */
const STILL_OPTIONS = { ...BASE, animation: 'fade' } as const
/** Sheets (the store switcher) rise from the bottom. */
const SHEET = { animation: 'slide_from_bottom' } as const
/** Signing in or out swaps the whole app: a cross-fade, not a slide. */
const SWAP = { animation: 'fade' } as const

/**
 * The app's screens behind the sign-in gate: signed in sees the tabs, an order, the store
 * switcher; signed out sees only sign-in. The splash stays up until the fonts and the saved
 * tokens are read, so nothing flashes.
 */
export default function RootNavigator() {
  // Hooks
  const { status } = useAuth()
  const reduced = useReducedMotion()
  const [fontsLoaded] = useFonts({
    Geist_400Regular,
    Geist_500Medium,
    Geist_600SemiBold,
    Geist_700Bold,
  })

  useEffect(() => {
    loadLocale().catch(() => undefined)
  }, [])

  useEffect(() => {
    if (fontsLoaded && status !== 'loading') SplashScreen.hideAsync().catch(() => undefined)
  }, [fontsLoaded, status])

  // Early returns
  if (!fontsLoaded || status === 'loading') return null

  return (
    <>
      <StatusBar style="dark" />
      <Stack screenOptions={reduced ? STILL_OPTIONS : SCREEN_OPTIONS}>
        <Stack.Protected guard={status === 'signedIn'}>
          <Stack.Screen name="(tabs)" options={SWAP} />
          <Stack.Screen name="order/[id]" />
          <Stack.Screen name="stores" options={reduced ? SWAP : SHEET} />
          <Stack.Screen name="customers" />
        </Stack.Protected>
        <Stack.Protected guard={status === 'signedOut'}>
          <Stack.Screen name="sign-in" options={SWAP} />
        </Stack.Protected>
      </Stack>
    </>
  )
}
