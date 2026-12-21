import * as Notifications from 'expo-notifications'
import { useRootNavigationState, useRouter } from 'expo-router'
import { useEffect } from 'react'
import { alertsCopy } from '@/data/alerts'
import { alertsHi } from '@/data/hi/alerts'
import { useAppActive } from '@/hooks/use-app-active'
import { useAuth } from '@/hooks/use-auth'
import { PUSH_SETTINGS_KEY } from '@/hooks/use-push-settings'
import { STORES_KEY } from '@/hooks/use-stores'
import { firstAnnounce, orderBanner, pushState, THIS_PHONE } from '@/lib/alert-state'
import { api } from '@/lib/api'
import { useCopy } from '@/lib/copy'
import {
  alertsBlocked,
  type OrderPushData,
  orderPushData,
  playOrderSound,
  registerForOrderAlerts,
  setForegroundHandler,
} from '@/lib/order-alerts'
import { queryClient } from '@/lib/query-client'

setForegroundHandler()

/** The lists a new order shows up in. */
export function refreshOrderLists() {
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
 * New-order alerts while signed in: saves this phone's push token (and tries again each time the
 * app comes to the front until it worked, e.g. after notifications were allowed in the phone's
 * settings), shows the banner, plays the coin and refreshes the lists when an order arrives with the app open, and opens the order when its notification
 * is tapped (also when the tap started the app).
 */
export function useOrderAlerts() {
  const { status } = useAuth()
  const copy = useCopy(alertsCopy, alertsHi)
  const router = useRouter()
  const navReady = Boolean(useRootNavigationState()?.key)
  const active = useAppActive()
  const signedIn = status === 'signedIn'
  const channelName = copy.channelName
  const channelSilentName = copy.channelSilentName

  useEffect(() => {
    if (!signedIn) {
      pushState.clear(THIS_PHONE)
      return
    }
    if (!active) return
    const register = async () => {
      // Once saved it stays saved, unless the phone's settings blocked alerts since.
      if (pushState.get(THIS_PHONE) === 'registered' && !(await alertsBlocked())) return
      const result = await registerForOrderAlerts({ channelName, channelSilentName })
      pushState.update(THIS_PHONE, () => result)
      await queryClient.invalidateQueries({ queryKey: PUSH_SETTINGS_KEY })
    }
    register().catch(() => undefined)
  }, [signedIn, active, channelName, channelSilentName])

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
      if (!data || !firstAnnounce(data.orderId)) return
      const { title, body } = n.request.content
      orderBanner.update(THIS_PHONE, () => ({
        orderId: data.orderId,
        title: title ?? '',
        body: body ?? '',
      }))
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
