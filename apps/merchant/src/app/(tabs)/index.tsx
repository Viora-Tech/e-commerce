import { useEffect, useState } from 'react'
import { View } from 'react-native'
import HomeBell from '@/components/home-bell'
import HomeBestSellers from '@/components/home-best-sellers'
import HomeLatestOrders from '@/components/home-latest-orders'
import HomeMonthCard from '@/components/home-month-card'
import HomeNextStep from '@/components/home-next-step'
import HomeNowCard from '@/components/home-now-card'
import HomeStart from '@/components/home-start'
import HomeStockComing from '@/components/home-stock-coming'
import HomeTodayCard from '@/components/home-today-card'
import HomeTodoCard from '@/components/home-todo-card'
import HomeWaitingCard from '@/components/home-waiting-card'
import HomeWorthCard from '@/components/home-worth-card'
import OrderAlertsNotice from '@/components/order-alerts-notice'
import PageHeader from '@/components/page-header'
import Screen from '@/components/screen'
import { homeHi } from '@/data/hi/home'
import { homeCopy } from '@/data/home'
import { refreshHome, useNextJob, useTodayNumbers } from '@/hooks/use-home'
import { useMay } from '@/hooks/use-member'
import { useStores } from '@/hooks/use-stores'
import { useCopy } from '@/lib/copy'
import { eyebrowDate, istHour } from '@/lib/format'
import { scrollWatch } from '@/lib/scroll-watch'

/**
 * Home (Figma V3): today, the next job and what waits for an answer. The cards under those ask for
 * their figures only once these are in and the member scrolls near them.
 */
export default function HomeScreen() {
  // Hooks
  const copy = useCopy(homeCopy, homeHi)
  const stores = useStores()
  const { isLoading } = useTodayNumbers(useMay('analytics.read'), false)
  const { job, settled } = useNextJob()
  const [watch] = useState(scrollWatch)
  const [refreshing, setRefreshing] = useState(false)

  useEffect(() => {
    if (settled && !isLoading) watch.release()
  }, [settled, isLoading, watch])

  // Event handlers
  const handleRefresh = async () => {
    setRefreshing(true)
    await refreshHome()
    setRefreshing(false)
  }

  // Render logic
  const hour = istHour()
  const greeting = hour < 12 ? copy.morning : hour < 17 ? copy.afternoon : copy.evening
  const active = stores.data?.stores.find(
    (s) => s.organizationId === stores.data?.activeOrganizationId,
  )
  const eyebrow = [active?.name, eyebrowDate()].filter(Boolean).join(' · ')
  // With nothing to do, the suggestion moves up to where the work would be.
  const calm = job?.kind === 'calm'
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
      watch={watch}
      roomy
    >
      <OrderAlertsNotice />
      <HomeTodayCard />
      <HomeNextStep />
      <HomeTodoCard />
      <HomeWaitingCard />
      {calm ? <HomeWorthCard watch={watch} /> : null}
      <HomeLatestOrders watch={watch} />
      {calm ? null : <HomeWorthCard watch={watch} />}
      <HomeNowCard watch={watch} />
      <HomeMonthCard watch={watch} />
      <HomeBestSellers watch={watch} />
      <HomeStockComing watch={watch} />
    </Screen>
  )
}
