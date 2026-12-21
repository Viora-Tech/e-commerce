import { Radio } from 'lucide-react-native'
import { useState } from 'react'
import { Text } from 'react-native'
import Divider from '@/components/divider'
import EmptyCard from '@/components/empty-card'
import ErrorCard from '@/components/error-card'
import Eyebrow from '@/components/eyebrow'
import LiveEventRow from '@/components/live-event-row'
import LiveHeroCard from '@/components/live-hero-card'
import MoneyLine from '@/components/money-line'
import NightPage from '@/components/night-page'
import PageHeader from '@/components/page-header'
import Screen from '@/components/screen'
import SkeletonRows from '@/components/skeleton-rows'
import StaggerItem from '@/components/stagger-item'
import TrayCard from '@/components/tray-card'
import { analyticsCopy } from '@/data/analytics'
import { analyticsHi } from '@/data/hi/analytics'
import { useLive } from '@/hooks/use-analytics'
import { useTodayNumbers } from '@/hooks/use-home'
import { useStores } from '@/hooks/use-stores'
import { isForbidden } from '@/lib/api-error'
import { errorMessage } from '@/lib/auth-api'
import { useCopy } from '@/lib/copy'
import { count, money } from '@/lib/format'

/** Live view (Figma V2): who is on the store now. Asks every 15 seconds while it is open. */
export default function LiveScreen() {
  // Hooks
  const copy = useCopy(analyticsCopy, analyticsHi)
  const live = useLive()
  const today = useTodayNumbers()
  const stores = useStores()
  const [refreshing, setRefreshing] = useState(false)

  // Event handlers
  const handleRefresh = async () => {
    setRefreshing(true)
    await Promise.all([live.refetch(), today.refetch()])
    setRefreshing(false)
  }

  // Render logic
  const { live: words } = copy
  const refused = isForbidden(live.error)
  const m = today.data?.metrics
  const store = stores.data?.stores.find(
    (s) => s.organizationId === stores.data?.activeOrganizationId,
  )

  return (
    <NightPage>
      <Screen
        withTabBar={false}
        header={
          <PageHeader
            back
            eyebrow={[store?.name, words.now].filter(Boolean).join(' · ')}
            title={words.title}
          />
        }
        refreshing={refreshing}
        onRefresh={handleRefresh}
      >
        {live.isPending ? <SkeletonRows rows={4} /> : null}
        {live.isError ? (
          <ErrorCard
            message={refused ? copy.noAccess : errorMessage(live.error)}
            onRetry={refused ? undefined : () => live.refetch()}
          />
        ) : null}
        {live.data ? <LiveHeroCard live={live.data} /> : null}
        {live.data && m ? (
          <TrayCard gapClass="gap-3">
            <Eyebrow>{words.today}</Eyebrow>
            <MoneyLine label={words.sales} value={money(m.sales.value)} />
            <MoneyLine label={copy.orders} value={count(m.orders.value)} />
            <MoneyLine label={copy.visitors} value={count(m.visitors.value)} />
          </TrayCard>
        ) : null}
        {live.data ? (
          <>
            <Eyebrow>{words.happening}</Eyebrow>
            {live.data.events.length === 0 ? (
              <EmptyCard icon={Radio} title={words.quiet} body={words.quietBody} />
            ) : (
              <TrayCard inset="list">
                {live.data.events.map((e, i) => (
                  <StaggerItem key={e.id} index={i}>
                    {i > 0 ? <Divider inset /> : null}
                    <LiveEventRow event={e} />
                  </StaggerItem>
                ))}
              </TrayCard>
            )}
          </>
        ) : null}
        {live.data ? (
          <Text className="text-center font-body text-small text-muted">{words.refresh}</Text>
        ) : null}
      </Screen>
    </NightPage>
  )
}
