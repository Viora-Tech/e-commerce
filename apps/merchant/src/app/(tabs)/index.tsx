import { useQueryClient } from '@tanstack/react-query'
import { useRouter } from 'expo-router'
import { useState } from 'react'
import HomeBell from '@/components/home-bell'
import HomeTodayCard from '@/components/home-today-card'
import HomeTodoCard from '@/components/home-todo-card'
import NextStepCard from '@/components/next-step-card'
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
  const next =
    toShip > 0
      ? {
          title: toShip === 1 ? copy.shipTitleOne : fill(copy.shipTitle, { n: toShip }),
          body: copy.shipBody,
        }
      : { title: copy.calmTitle, body: copy.calmBody }

  return (
    <Screen
      header={<PageHeader eyebrow={eyebrow} title={greeting} action={<HomeBell />} />}
      refreshing={refreshing}
      onRefresh={handleRefresh}
    >
      <HomeTodayCard />
      <HomeTodoCard />
      {todos.data ? (
        <NextStepCard
          eyebrow={copy.nextStep}
          title={next.title}
          body={next.body}
          onPress={toShip > 0 ? () => router.navigate('/orders') : undefined}
        />
      ) : null}
    </Screen>
  )
}
