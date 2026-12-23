import '../../global.css'
import '@/lib/engine-fallbacks'
import { QueryClientProvider } from '@tanstack/react-query'
import * as SplashScreen from 'expo-splash-screen'
import AccentSync from '@/components/accent-sync'
import AuthProvider from '@/components/auth-provider'
import OrderAlerts from '@/components/order-alerts'
import RootNavigator from '@/components/root-navigator'
import SuccessOverlay from '@/components/success-overlay'
import ThemeProvider from '@/components/theme-provider'
import { queryClient } from '@/lib/query-client'

// Kept up until RootNavigator has the fonts and knows whether someone is signed in.
SplashScreen.preventAutoHideAsync().catch(() => undefined)

/** The app shell: data cache, sign-in state, look, then the screens. */
export default function RootLayout() {
  return (
    <QueryClientProvider client={queryClient}>
      <AuthProvider>
        <ThemeProvider>
          <RootNavigator />
          <OrderAlerts />
          <SuccessOverlay />
          <AccentSync />
        </ThemeProvider>
      </AuthProvider>
    </QueryClientProvider>
  )
}
