import { useLocalSearchParams, useRouter } from 'expo-router'
import {
  Globe,
  Monitor,
  PackageX,
  ReceiptText,
  ShoppingBag,
  TriangleAlert,
} from 'lucide-react-native'
import { useState } from 'react'
import ContactCards from '@/components/contact-cards'
import Divider from '@/components/divider'
import EmptyCard from '@/components/empty-card'
import ErrorCard from '@/components/error-card'
import HeaderMenu from '@/components/header-menu'
import MenuRow from '@/components/menu-row'
import NoticeCard from '@/components/notice-card'
import PageHeader from '@/components/page-header'
import ReturnActions from '@/components/return-actions'
import ReturnFactsCard from '@/components/return-facts-card'
import ReturnHeroCard from '@/components/return-hero-card'
import ReturnSaysCard from '@/components/return-says-card'
import ReturnTimelineCard from '@/components/return-timeline-card'
import Screen from '@/components/screen'
import SkeletonRows from '@/components/skeleton-rows'
import StaggerItem from '@/components/stagger-item'
import TrayCard from '@/components/tray-card'
import { commonCopy } from '@/data/common'
import { commonHi } from '@/data/hi/common'
import { returnsHi } from '@/data/hi/returns'
import { returnsCopy } from '@/data/returns'
import { useCan } from '@/hooks/use-member'
import { useOrder } from '@/hooks/use-orders'
import { useAftercare, useReturn } from '@/hooks/use-returns'
import { errorMessage } from '@/lib/auth-api'
import { openAdmin } from '@/lib/contact'
import { fill, useCopy } from '@/lib/copy'
import { returnSteps } from '@/lib/return-steps'
import type { ReturnDetail } from '@/lib/return-types'
import { returnPerson, variantWords } from '@/lib/return-words'

type Loaded = ReturnDetail | null | undefined

/** An exchange or a claim has more to read: the swap, its rules and the new order. */
const isSided = (r: Loaded) => r?.kind === 'exchange' || r?.kind === 'warranty'
const isRefunded = (r: Loaded) => r?.resolution === 'refund'

/** One return (Figma V2): what comes back and why, and the one next step with its confirm. */
export default function ReturnScreen() {
  // Hooks
  const copy = useCopy(returnsCopy, returnsHi)
  const common = useCopy(commonCopy, commonHi)
  const { id } = useLocalSearchParams<{ id: string }>()
  const router = useRouter()
  const can = useCan()
  const query = useReturn(id)
  const aftercare = useAftercare(id, isSided(query.data))
  // Read only to see whether the payment company refused the refund afterwards.
  const order = useOrder(query.data?.orderId ?? '', isRefunded(query.data))
  const [unsure, setUnsure] = useState(false)
  const [refreshing, setRefreshing] = useState(false)

  // Event handlers
  const handleRefresh = async () => {
    setRefreshing(true)
    const [fresh] = await Promise.all([
      query.refetch(),
      isSided(query.data) ? aftercare.refetch() : undefined,
      isRefunded(query.data) ? order.refetch() : undefined,
    ])
    // Only a real answer clears the warning; after a failed read the buttons stay away.
    if (fresh.isSuccess) setUnsure(false)
    setRefreshing(false)
  }
  const handleOrder = (orderId: string) => () =>
    router.push({ pathname: '/order/[id]', params: { id: orderId } })

  // Render logic
  const r = query.data
  const { detail: words } = copy
  const name = r ? (returnPerson(r) ?? copy.theCustomer) : ''
  const more = aftercare.data ?? null
  const plan = r ? returnSteps(r, more, can) : null
  const line = more?.exchange?.lines[0]
  const swap =
    r?.preferredResolution === 'exchange' && line?.wanted
      ? { from: variantWords(line.from, line.title), to: variantWords(line.wanted, line.title) }
      : null
  const item = [line?.title, swap?.to].filter(Boolean).join(', ')
  const ids = r?.refundIds ?? []
  const refundFailed =
    order.data?.refunds.some((f) => ids.includes(f.id) && f.status === 'failed') ?? false
  const newOrder = more?.newOrder

  return (
    <Screen
      withTabBar={false}
      header={
        <PageHeader
          back
          eyebrow={r ? fill(words.eyebrow, { n: r.order.number, name }) : undefined}
          title={r ? fill(words.title, { label: r.label }) : copy.kind.return}
          action={
            r ? (
              <HeaderMenu
                title={fill(words.title, { label: r.label })}
                items={[
                  {
                    key: 'browser',
                    icon: Globe,
                    label: common.openBrowser,
                    onPress: () => openAdmin(`/orders/returns/${id}`, common.noBrowser),
                  },
                ]}
              />
            ) : undefined
          }
        />
      }
      refreshing={refreshing}
      onRefresh={handleRefresh}
    >
      {query.isPending ? <SkeletonRows rows={4} /> : null}
      {query.isError && !r ? (
        <ErrorCard message={errorMessage(query.error)} onRetry={() => query.refetch()} />
      ) : null}
      {r === null ? <EmptyCard icon={PackageX} title={words.notFound} /> : null}
      {r && plan ? (
        <>
          <StaggerItem index={0}>
            <ReturnHeroCard detail={r} swap={swap}>
              <ReturnActions
                detail={r}
                steps={plan.steps}
                name={name}
                item={item}
                unsure={unsure}
                checking={refreshing}
                onUnsure={() => setUnsure(true)}
                onCheck={handleRefresh}
              />
            </ReturnHeroCard>
          </StaggerItem>
          {aftercare.isError ? (
            <ErrorCard
              message={errorMessage(aftercare.error)}
              onRetry={() => aftercare.refetch()}
            />
          ) : null}
          {refundFailed ? (
            <NoticeCard
              icon={TriangleAlert}
              tone="bad"
              title={words.refundFailed}
              body={fill(words.refundFailedBody, { n: r.order.number })}
            />
          ) : null}
          {plan.computer ? (
            <NoticeCard
              icon={Monitor}
              title={copy.act.computer.title}
              body={copy.act.computer[plan.computer]}
            />
          ) : null}
          {r.kind === 'rto' ? null : (
            <StaggerItem index={1}>
              <ReturnSaysCard detail={r} />
            </StaggerItem>
          )}
          <StaggerItem index={2}>
            <ReturnFactsCard detail={r} />
          </StaggerItem>
          <StaggerItem index={3}>
            <ReturnTimelineCard detail={r} />
          </StaggerItem>
          <ContactCards
            phone={r.order.phone ?? r.order.address?.phone ?? null}
            email={r.order.email}
          />
          <TrayCard inset="list">
            <MenuRow
              icon={ReceiptText}
              label={fill(words.openOrder, { n: r.order.number })}
              onPress={handleOrder(r.orderId)}
            />
            {newOrder ? (
              <>
                <Divider inset />
                <MenuRow
                  icon={ShoppingBag}
                  label={fill(words.openNewOrder, { n: newOrder.number })}
                  onPress={handleOrder(newOrder.id)}
                />
              </>
            ) : null}
          </TrayCard>
        </>
      ) : null}
    </Screen>
  )
}
