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
import { useAuth } from '@/hooks/use-auth'
import { loadLocale } from '@/lib/locale'
import { colors } from '@/lib/theme'

const SCREEN_OPTIONS = { headerShown: false, contentStyle: { backgroundColor: colors.canvas } }

/**
 * The app's screens behind the sign-in gate: signed in sees the tabs, an order, the store
 * switcher; signed out sees only sign-in. The splash stays up until the fonts and the saved
 * tokens are read, so nothing flashes.
 */
export default function RootNavigator() {
  // Hooks
  const { status } = useAuth()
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
      <Stack screenOptions={SCREEN_OPTIONS}>
        <Stack.Protected guard={status === 'signedIn'}>
          <Stack.Screen name="(tabs)" />
          <Stack.Screen name="order/[id]" />
          <Stack.Screen name="stores" />
          <Stack.Screen name="customers" />
        </Stack.Protected>
        <Stack.Protected guard={status === 'signedOut'}>
          <Stack.Screen name="sign-in" />
        </Stack.Protected>
      </Stack>
    </>
  )
}
