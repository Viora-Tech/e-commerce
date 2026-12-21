import { useQuery } from '@tanstack/react-query'
import { useEffect, useRef } from 'react'
import { alertsCopy } from '@/data/alerts'
import { alertsHi } from '@/data/hi/alerts'
import { useAppActive } from '@/hooks/use-app-active'
import { useAuth } from '@/hooks/use-auth'
import { useCan } from '@/hooks/use-member'
import { refreshOrderLists } from '@/hooks/use-order-alerts'
import { usePushSettings } from '@/hooks/use-push-settings'
import { firstAnnounce, orderBanner, THIS_PHONE } from '@/lib/alert-state'
import { api } from '@/lib/api'
import { fill, useCopy } from '@/lib/copy'
import { money } from '@/lib/format'
import { arrivedOrders } from '@/lib/new-orders'
import { playOrderSound } from '@/lib/order-alerts'

const CHECK_MS = 20_000
const LOOK_AT = 25

/**
 * Finds new orders by itself while the app is open, so the banner and the coin also come where no
 * push can (Expo Go, a build without Firebase). Follows the phone's Order alerts switches.
 */
export function useNewOrders() {
  const copy = useCopy(alertsCopy, alertsHi)
  const { status } = useAuth()
  const can = useCan()
  const active = useAppActive()
  const signedIn = status === 'signedIn'
  const settings = usePushSettings(signedIn).data
  const seen = useRef<Set<string> | null>(null)

  const { data } = useQuery({
    queryKey: ['newOrders'],
    queryFn: () => api.orders.list({ page: 1, perPage: LOOK_AT }),
    enabled: signedIn && active && can('orders.read') && settings !== undefined,
    refetchInterval: CHECK_MS,
    staleTime: 0,
  })

  useEffect(() => {
    if (!signedIn) seen.current = null
  }, [signedIn])

  useEffect(() => {
    if (!data || !settings) return
    const before = seen.current
    seen.current = new Set([...(before ?? []), ...data.items.map((o) => o.id)])
    if (!before) return
    const arrived = arrivedOrders(data.items, before, settings.minTotalPaise).filter((o) =>
      firstAnnounce(o.id),
    )
    const newest = arrived[0]
    if (!newest) return
    refreshOrderLists()
    if (!settings.alertsOn) return
    const name = newest.customerName?.trim().split(/\s+/)[0]
    const total = money(newest.totalPaise)
    orderBanner.update(THIS_PHONE, () => ({
      orderId: newest.id,
      title:
        arrived.length > 1
          ? fill(copy.bannerMany, { n: arrived.length })
          : fill(copy.bannerTitle, { number: newest.number }),
      body: name ? fill(copy.bannerBody, { total, name }) : total,
    }))
    if (settings.soundOn) playOrderSound()
  }, [data, settings, copy])
}
