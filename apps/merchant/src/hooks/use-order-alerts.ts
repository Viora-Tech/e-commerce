import * as Notifications from 'expo-notifications'
import { useRootNavigationState, useRouter } from 'expo-router'
import { useEffect } from 'react'
import { alertsCopy } from '@/data/alerts'
import { alertsHi } from '@/data/hi/alerts'
import { useAuth } from '@/hooks/use-auth'
import { PUSH_SETTINGS_KEY } from '@/hooks/use-push-settings'
import { STORES_KEY } from '@/hooks/use-stores'
import { api } from '@/lib/api'
import { useCopy } from '@/lib/copy'
import {
  type OrderPushData,
  orderPushData,
  playOrderSound,
  registerForOrderAlerts,
  setForegroundHandler,
} from '@/lib/order-alerts'
import { queryClient } from '@/lib/query-client'

setForegroundHandler()

/** The lists a new order shows up in. */
function refreshOrderLists() {
  for (const key of [['orders'], ['home'], ['dashboard']]) {
    queryClient.invalidateQueries({ queryKey: key }).catch(() => undefined)
  }
}

/** The order's store, if the app is in another one: switch first, as the store switcher does. */
async function openStoreOf(data: OrderPushData) {
  if (!data.organizationId) return
  const stores = await queryClient.fetchQuery({
    queryKey: STORES_KEY,
    queryFn: () => api.mobileAuth.stores(),
  })
  if (stores.activeOrganizationId === data.organizationId) return
  await api.mobileAuth.switchStore({ organizationId: data.organizationId })
  queryClient.clear()
}

/**
 * New-order alerts while signed in: saves this phone's push token, plays the coin and refreshes
 * the lists when an order arrives with the app open, and opens the order when its notification
 * is tapped (also when the tap started the app).
 */
export function useOrderAlerts() {
  const { status } = useAuth()
  const copy = useCopy(alertsCopy, alertsHi)
  const router = useRouter()
  const navReady = Boolean(useRootNavigationState()?.key)
  const signedIn = status === 'signedIn'
  const channelName = copy.channelName
  const channelSilentName = copy.channelSilentName

  useEffect(() => {
    if (!signedIn) return
    registerForOrderAlerts({ channelName, channelSilentName }).then(() =>
      queryClient.invalidateQueries({ queryKey: PUSH_SETTINGS_KEY }),
    )
  }, [signedIn, channelName, channelSilentName])

  useEffect(() => {
    if (!signedIn || !navReady) return
    const open = (response: Notifications.NotificationResponse | null) => {
      const data = orderPushData(response?.notification)
      if (!data) return
      Notifications.clearLastNotificationResponseAsync().catch(() => undefined)
      openStoreOf(data)
        .catch(() => undefined)
        .finally(() => router.push({ pathname: '/order/[id]', params: { id: data.orderId } }))
    }
    const received = Notifications.addNotificationReceivedListener((n) => {
      const data = orderPushData(n)
      if (!data) return
      if (data.sound) playOrderSound()
      refreshOrderLists()
    })
    const tapped = Notifications.addNotificationResponseReceivedListener(open)
    Notifications.getLastNotificationResponseAsync()
      .then(open)
      .catch(() => undefined)
    return () => {
      received.remove()
      tapped.remove()
    }
  }, [signedIn, navReady, router])
}
