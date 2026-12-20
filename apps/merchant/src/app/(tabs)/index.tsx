import { useQueryClient } from '@tanstack/react-query'
import { useRouter } from 'expo-router'
import { useState } from 'react'
import { View } from 'react-native'
import HomeBell from '@/components/home-bell'
import HomeStart from '@/components/home-start'
import HomeTodayCard from '@/components/home-today-card'
import HomeTodoCard from '@/components/home-todo-card'
import NextStepCard from '@/components/next-step-card'
import OrderAlertsNotice from '@/components/order-alerts-notice'
import PageHeader from '@/components/page-header'
import Screen from '@/components/screen'
import { homeHi } from '@/data/hi/home'
import { homeCopy } from '@/data/home'
import { useHomeTodos } from '@/hooks/use-home'
import { useStores } from '@/hooks/use-stores'
import { fill, useCopy } from '@/lib/copy'
import { eyebrowDate, istHour } from '@/lib/format'

/** Home (Figma P1): today's sales, what to do, and the next step. */
export default function HomeScreen() {
  // Hooks
  const copy = useCopy(homeCopy, homeHi)
  const router = useRouter()
  const queryClient = useQueryClient()
  const stores = useStores()
  const todos = useHomeTodos()
  const [refreshing, setRefreshing] = useState(false)

  // Event handlers
  const handleRefresh = async () => {
    setRefreshing(true)
    await Promise.all([
      queryClient.refetchQueries({ queryKey: ['dashboard'] }),
      queryClient.refetchQueries({ queryKey: ['home'] }),
      queryClient.refetchQueries({ queryKey: ['orders', 'codToConfirm'] }),
      queryClient.refetchQueries({ queryKey: ['activity'], type: 'active' }),
    ])
    setRefreshing(false)
  }

  // Render logic
  const hour = istHour()
  const greeting = hour < 12 ? copy.morning : hour < 17 ? copy.afternoon : copy.evening
  const active = stores.data?.stores.find(
    (s) => s.organizationId === stores.data?.activeOrganizationId,
  )
  const eyebrow = [active?.name, eyebrowDate()].filter(Boolean).join(' · ')
  const toShip = todos.data?.toShip ?? 0
  const toPickUp = todos.data?.toPickUp ?? 0
  // A booked parcel is one tap from leaving, so it comes before packing the next one.
  const next =
    toPickUp > 0
      ? {
          title: toPickUp === 1 ? copy.pickupTitleOne : fill(copy.pickupTitle, { n: toPickUp }),
          body: copy.pickupBody,
          onPress: () => router.push('/shipments'),
        }
      : toShip > 0
        ? {
            title: toShip === 1 ? copy.shipTitleOne : fill(copy.shipTitle, { n: toShip }),
            body: copy.shipBody,
            onPress: () =>
              router.navigate({ pathname: '/orders', params: { tab: 'toShip', at: Date.now() } }),
          }
        : { title: copy.calmTitle, body: copy.calmBody }

  const actions = (
    <View className="flex-row gap-2">
      <HomeStart />
      <HomeBell />
    </View>
  )

  return (
    <Screen
      header={<PageHeader eyebrow={eyebrow} title={greeting} action={actions} />}
      refreshing={refreshing}
      onRefresh={handleRefresh}
    >
      <OrderAlertsNotice />
      <HomeTodayCard />
      <HomeTodoCard />
      {todos.data ? <NextStepCard eyebrow={copy.nextStep} {...next} /> : null}
    </Screen>
  )
}
