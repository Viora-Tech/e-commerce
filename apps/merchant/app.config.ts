import type { ExpoConfig } from 'expo/config'

/**
 * The Koomerce merchant app. `extra.apiUrl` is the admin origin whose `/api/rpc` the app calls;
 * leave EXPO_PUBLIC_API_URL unset in development and the app uses the computer running
 * `expo start` on port 3200 (see src/lib/config.ts).
 */
const config: ExpoConfig = {
  name: 'Koomerce',
  slug: 'koomerce-merchant',
  scheme: 'koomerce',
  version: '0.1.0',
  orientation: 'portrait',
  userInterfaceStyle: 'light',
  newArchEnabled: true,
  backgroundColor: '#f2f2ef',
  ios: {
    bundleIdentifier: 'app.koomerce.merchant',
    supportsTablet: false,
    infoPlist: {
      // Development builds call the admin on the LAN over plain http.
      NSAppTransportSecurity: { NSAllowsLocalNetworking: true },
    },
  },
  android: {
    package: 'app.koomerce.merchant',
    edgeToEdgeEnabled: true,
  },
  plugins: [
    'expo-router',
    'expo-secure-store',
    'expo-font',
    ['expo-splash-screen', { backgroundColor: '#f2f2ef' }],
    // New-order push (src/lib/order-alerts.ts): the coin sound is bundled for iOS and Android;
    // the server names it `order_coin.wav` and the Android channel `orders`.
    [
      'expo-notifications',
      {
        sounds: ['./assets/sounds/order_coin.wav'],
        color: '#111111',
        defaultChannel: 'orders',
      },
    ],
  ],
  experiments: { typedRoutes: true },
  extra: {
    apiUrl: process.env.EXPO_PUBLIC_API_URL ?? null,
    // After `eas init`, add here: eas: { projectId: '<the id it prints>' } (README › Builds).
  },
}

export default config
