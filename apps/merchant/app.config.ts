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
  // Follows the phone, or the member's choice on the Store tab (src/components/theme-provider.tsx).
  userInterfaceStyle: 'automatic',
  // The Koomerce mark of packages/ui/src/brand, white on #151515 like the admin's app icon.
  icon: './assets/images/icon.png',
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
    adaptiveIcon: {
      foregroundImage: './assets/images/adaptive-foreground.png',
      monochromeImage: './assets/images/adaptive-monochrome.png',
      backgroundColor: '#151515',
    },
  },
  plugins: [
    'expo-router',
    'expo-secure-store',
    'expo-font',
    // Canvas colours of src/lib/palette.ts, so the app opens on the same background.
    [
      'expo-splash-screen',
      {
        image: './assets/images/splash-mark-light.png',
        imageWidth: 120,
        backgroundColor: '#f2f2ef',
        dark: { image: './assets/images/splash-mark-dark.png', backgroundColor: '#0a0a0a' },
      },
    ],
    // New-order push (src/lib/order-alerts.ts): the coin sound is bundled for iOS and Android;
    // the server names it `order_coin.wav` and the Android channel `orders`.
    [
      'expo-notifications',
      {
        icon: './assets/images/notification-icon.png',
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
