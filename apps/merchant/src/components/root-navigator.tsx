import { Stack } from 'expo-router'
import { StatusBar } from 'expo-status-bar'
import { useReducedMotion } from 'react-native-reanimated'
import { useAppReady } from '@/hooks/use-app-ready'
import { useAuth } from '@/hooks/use-auth'
import { useTheme } from '@/hooks/use-theme'

/** Pages slide in from the right and back out on back (the swipe-back gesture follows). */
const SLIDE = { animation: 'slide_from_right' } as const
/** Sheets (the store switcher) rise from the bottom. */
const SHEET = { animation: 'slide_from_bottom' } as const
/** A cross-fade: signing in or out swaps the whole app; also every page with reduced motion. */
const SWAP = { animation: 'fade' } as const

/**
 * The app's screens behind the sign-in gate: signed in sees the tabs, an order, the store
 * switcher; signed out sees only sign-in. The splash stays up until the fonts, the saved
 * tokens and the saved look are read, so nothing flashes.
 */
export default function RootNavigator() {
  // Hooks
  const { status } = useAuth()
  const { scheme, colors } = useTheme()
  const ready = useAppReady()
  const reduced = useReducedMotion()

  // Early returns
  if (!ready) return null

  // Render logic
  const screenOptions = {
    headerShown: false,
    contentStyle: { backgroundColor: colors.canvas },
    ...(reduced ? SWAP : SLIDE),
  }
  // Sign-in has a black top in both looks, so its clock and battery are always light.
  const bar = scheme === 'dark' || status === 'signedOut' ? 'light' : 'dark'

  return (
    <>
      <StatusBar style={bar} />
      <Stack screenOptions={screenOptions}>
        <Stack.Protected guard={status === 'signedIn'}>
          <Stack.Screen name="(tabs)" options={SWAP} />
          <Stack.Screen name="order/[id]" />
          <Stack.Screen name="new-order" options={reduced ? SWAP : SHEET} />
          <Stack.Screen name="take-payment/[id]" />
          <Stack.Screen name="refund/[id]" options={reduced ? SWAP : SHEET} />
          <Stack.Screen name="unfinished" />
          <Stack.Screen name="left-checkout/[id]" />
          <Stack.Screen name="ship/[id]" />
          <Stack.Screen name="shipments" />
          <Stack.Screen name="product/[id]" />
          <Stack.Screen name="add-stock" />
          <Stack.Screen name="scan" options={reduced ? SWAP : SHEET} />
          <Stack.Screen name="serials" />
          <Stack.Screen name="serial/[id]" />
          <Stack.Screen name="serial-find" options={reduced ? SWAP : SHEET} />
          <Stack.Screen name="serial-add/[id]" options={reduced ? SWAP : SHEET} />
          <Stack.Screen name="purchase-orders" />
          <Stack.Screen name="purchase-order/[id]" />
          <Stack.Screen name="receive/[id]" options={reduced ? SWAP : SHEET} />
          <Stack.Screen name="pack/[id]" options={reduced ? SWAP : SHEET} />
          <Stack.Screen name="stores" options={reduced ? SWAP : SHEET} />
          <Stack.Screen name="customers" />
          <Stack.Screen name="customer/[id]" />
          <Stack.Screen name="inbox" />
          <Stack.Screen name="chat/[id]" />
          <Stack.Screen name="order-alerts" />
          <Stack.Screen name="returns" />
          <Stack.Screen name="return/[id]" />
          <Stack.Screen name="analytics" />
          <Stack.Screen name="live" />
          <Stack.Screen name="discounts" />
          <Stack.Screen name="notifications" />
          <Stack.Screen name="settings" />
        </Stack.Protected>
        <Stack.Protected guard={status === 'signedOut'}>
          <Stack.Screen name="sign-in" options={SWAP} />
        </Stack.Protected>
      </Stack>
    </>
  )
}
