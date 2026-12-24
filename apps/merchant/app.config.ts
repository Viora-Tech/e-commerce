import { existsSync } from 'node:fs'
import { join } from 'node:path'
import type { ExpoConfig } from 'expo/config'

/** Said by iOS when the app first asks for the camera; Android shows its own words. */
const CAMERA_REASON =
  'Koomerce uses the camera to scan product barcodes and to take product photos.'

/**
 * The Firebase file Android needs before it can get a push while the app is closed. It comes from
 * the Firebase console, next to this file; without it the build still works, only those pushes do not.
 */
const GOOGLE_SERVICES = './google-services.json'
const hasFirebase = existsSync(join(__dirname, GOOGLE_SERVICES))

/** The Expo project (`eas init`): builds, pushes and over-the-air updates live under it. */
const EAS_PROJECT_ID = 'de640c57-d760-43c1-a5d9-5f13b8931b1e'

/** App Store and Play Store builds (eas.json "production"): no development-only settings. */
const storeBuild = process.env.EAS_BUILD_PROFILE === 'production'

/**
 * The Koomerce merchant app. `extra.apiUrl` is the admin origin whose `/api/rpc` the app calls;
 * leave EXPO_PUBLIC_API_URL unset in development and the app uses the computer running
 * `expo start` on port 3200 (see src/lib/config.ts).
 */
const config: ExpoConfig = {
  name: 'Koomerce',
  slug: 'koomerce-merchant',
  scheme: 'koomerce',
  // The store version. A change made only in the app's code goes out as an over-the-air update
  // (expo-updates) without a new store version; bump this for a new build (native change).
  version: '1.0.0',
  // Updates only reach builds of the same version: an update never lands on a build whose
  // native code it does not match.
  runtimeVersion: { policy: 'appVersion' },
  updates: { url: `https://u.expo.dev/${EAS_PROJECT_ID}` },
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
      // Only HTTPS and Apple's own encryption: answers App Store Connect's export question.
      ITSAppUsesNonExemptEncryption: false,
      // Development builds call the admin on the LAN over plain http; store builds never do.
      ...(storeBuild ? {} : { NSAppTransportSecurity: { NSAllowsLocalNetworking: true } }),
    },
  },
  android: {
    package: 'app.koomerce.merchant',
    ...(hasFirebase ? { googleServicesFile: GOOGLE_SERVICES } : {}),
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
    // The barcode scanner (src/app/scan.tsx) and photos on the product page. Neither records
    // sound, so the microphone permission is kept out on both phones.
    [
      'expo-camera',
      { cameraPermission: CAMERA_REASON, microphonePermission: false, recordAudioAndroid: false },
    ],
    [
      'expo-image-picker',
      {
        cameraPermission: CAMERA_REASON,
        photosPermission: 'Koomerce opens your photos so you can choose a picture for a product.',
        microphonePermission: false,
      },
    ],
  ],
  experiments: { typedRoutes: true },
  extra: {
    apiUrl: process.env.EXPO_PUBLIC_API_URL ?? null,
    eas: { projectId: EAS_PROJECT_ID },
  },
}

export default config
