import '../../global.css'
import { QueryClientProvider } from '@tanstack/react-query'
import * as SplashScreen from 'expo-splash-screen'
import AuthProvider from '@/components/auth-provider'
import OrderAlerts from '@/components/order-alerts'
import RootNavigator from '@/components/root-navigator'
import { queryClient } from '@/lib/query-client'

// Kept up until RootNavigator has the fonts and knows whether someone is signed in.
SplashScreen.preventAutoHideAsync().catch(() => undefined)

/** The app shell: data cache, sign-in state, then the screens. */
export default function RootLayout() {
  return (
    <QueryClientProvider client={queryClient}>
      <AuthProvider>
        <RootNavigator />
        <OrderAlerts />
      </AuthProvider>
    </QueryClientProvider>
  )
}
