/**
 * New-order push for the merchant app. The server (packages/core/src/push/mobile-deliver.ts)
 * sends "New order #2481 / ₹2,499 · Asha" through Expo with `data.type = 'new_order'`, on the
 * Android channel `orders` (coin sound) or `orders-silent`, and the iOS sound `order_coin.wav`.
 * The file names and channel ids here must match that file and app.config.ts.
 *
 * Expo Go cannot do all of it: on Android it gets no remote pushes at all, and neither Expo Go
 * plays the custom sound for a push. An Android build needs google-services.json and the Firebase
 * key saved at Expo. With the app open, use-new-orders.ts finds new orders without any push. See
 * docs/handoff/changes/2026-12-20-merchant-app-order-alerts-fix.md.
 */
import { type AudioPlayer, createAudioPlayer } from 'expo-audio'
import Constants, { ExecutionEnvironment } from 'expo-constants'
import * as Device from 'expo-device'
import * as Notifications from 'expo-notifications'
import { Platform } from 'react-native'
import type { PushState } from './alert-state'
import { api } from './api'

const IN_EXPO_GO = Constants.executionEnvironment === ExecutionEnvironment.StoreClient

export const ORDER_CHANNEL = 'orders'
export const ORDER_CHANNEL_SILENT = 'orders-silent'
export const ORDER_SOUND = 'order_coin.wav'

/** What a new-order push carries besides its words. */
export type OrderPushData = {
  type: 'new_order'
  orderId: string
  storeId: string
  organizationId: string | null
  sound: boolean
}

export function orderPushData(n: Notifications.Notification | undefined): OrderPushData | null {
  const data = n?.request.content.data as Partial<OrderPushData> | undefined
  return data?.type === 'new_order' && typeof data.orderId === 'string'
    ? (data as OrderPushData)
    : null
}

/**
 * With the app open, a new order shows the app's own banner and plays the coin there
 * (use-order-alerts.ts), so the phone's banner and sound stay out of the way and nothing rings
 * twice. Every other alert (the test) keeps the phone's banner.
 */
export function setForegroundHandler(): void {
  Notifications.setNotificationHandler({
    handleNotification: async (n) => {
      const newOrder = orderPushData(n) !== null
      return {
        shouldShowBanner: !newOrder,
        shouldShowList: true,
        shouldPlaySound: false,
        shouldSetBadge: false,
      }
    },
  })
}

/** True when the phone's settings no longer let this app show notifications. */
export async function alertsBlocked(): Promise<boolean> {
  const { status } = await Notifications.getPermissionsAsync()
  return status !== 'granted'
}

let player: AudioPlayer | null = null

/** The coin, played by the app itself while it is open. */
export function playOrderSound(): void {
  try {
    player ??= createAudioPlayer(require('../../assets/sounds/order_coin.wav'))
    player.seekTo(0).catch(() => undefined)
    player.play()
  } catch {
    // A sound that cannot play never gets in the way of the alert.
  }
}

let testPlayer: AudioPlayer | null = null

/**
 * Store › Order alerts › Try the alert: plays the coin in the app (works in Expo Go too) and shows
 * a sample alert straight away as a local notification, so the member can hear and see it without
 * a real order. The sample carries no order id, so tapping it opens nothing.
 */
export async function sendTestAlert(text: { title: string; body: string }): Promise<void> {
  try {
    testPlayer ??= createAudioPlayer(require('../../assets/sounds/order_coin.wav'))
    await testPlayer.seekTo(0).catch(() => undefined)
    testPlayer.play()
  } catch {
    // No sound is no reason to skip the banner.
  }
  try {
    let { status } = await Notifications.getPermissionsAsync()
    if (status === 'undetermined') status = (await Notifications.requestPermissionsAsync()).status
    if (status !== 'granted') return
    await Notifications.scheduleNotificationAsync({
      content: { title: text.title, body: text.body, data: { type: 'test' }, sound: false },
      trigger: Platform.OS === 'android' ? { channelId: ORDER_CHANNEL_SILENT } : null,
    })
  } catch {
    // Expo Go or a phone that refuses: the coin above already played.
  }
}

/**
 * Android channels. A channel's sound cannot change after it is made, so Sound on and off are
 * two channels and the server picks one per phone.
 */
async function ensureChannels(copy: ChannelNames): Promise<void> {
  if (Platform.OS !== 'android') return
  await Notifications.setNotificationChannelAsync(ORDER_CHANNEL, {
    name: copy.channelName,
    importance: Notifications.AndroidImportance.MAX,
    sound: ORDER_SOUND,
    vibrationPattern: [0, 180, 120, 180],
    lockscreenVisibility: Notifications.AndroidNotificationVisibility.PUBLIC,
  })
  await Notifications.setNotificationChannelAsync(ORDER_CHANNEL_SILENT, {
    name: copy.channelSilentName,
    importance: Notifications.AndroidImportance.HIGH,
    sound: null,
    vibrationPattern: [0, 180],
    lockscreenVisibility: Notifications.AndroidNotificationVisibility.PUBLIC,
  })
}

function projectId(): string | undefined {
  const extra = Constants.expoConfig?.extra as { eas?: { projectId?: string } } | undefined
  return extra?.eas?.projectId ?? Constants.easConfig?.projectId
}

/** The channel names Android shows in the app's notification settings, in the member's language. */
export type ChannelNames = { channelName: string; channelSilentName: string }

/**
 * Asks for permission (once), makes the channels, and saves this phone's Expo push token on the
 * server. Never throws; the answer says what stands in the way, and the Order alerts page shows it.
 */
export async function registerForOrderAlerts(names: ChannelNames): Promise<PushState> {
  try {
    await ensureChannels(names)
    let { status } = await Notifications.getPermissionsAsync()
    if (status === 'undetermined') {
      status = (await Notifications.requestPermissionsAsync()).status
    }
    if (status !== 'granted') {
      await api.mobileAuth.removePushToken().catch(() => undefined)
      return 'denied'
    }
    if (!Device.isDevice) return 'failed'
    const id = projectId()
    const { data: token } = await Notifications.getExpoPushTokenAsync(id ? { projectId: id } : {})
    await api.mobileAuth.registerPushToken({
      token,
      platform: Platform.OS === 'ios' ? 'ios' : 'android',
    })
    return 'registered'
  } catch (err) {
    console.warn('order alerts: could not register this phone', err)
    return IN_EXPO_GO ? 'expoGo' : 'failed'
  }
}
