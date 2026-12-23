import { type Href, useRouter } from 'expo-router'
import {
  BellOff,
  Bug,
  ImageOff,
  IndianRupee,
  type LucideIcon,
  MailWarning,
  MessageCircle,
  PackageMinus,
  PackageX,
  ShoppingBag,
  Undo2,
} from 'lucide-react-native'
import { Fragment, useState } from 'react'
import ActivityRow from '@/components/activity-row'
import Divider from '@/components/divider'
import EmptyCard from '@/components/empty-card'
import ErrorCard from '@/components/error-card'
import Eyebrow from '@/components/eyebrow'
import FirstNdrCard from '@/components/first-ndr-card'
import PageHeader from '@/components/page-header'
import Screen from '@/components/screen'
import SkeletonRows from '@/components/skeleton-rows'
import StaggerItem from '@/components/stagger-item'
import TrayCard from '@/components/tray-card'
import { notificationsHi } from '@/data/hi/notifications'
import { notificationsCopy } from '@/data/notifications'
import { useActivity } from '@/hooks/use-activity'
import { useCan } from '@/hooks/use-member'
import { useNdrQueue } from '@/hooks/use-shipments'
import { type ActivityEvent, type AttentionKey, attentionItems, eventDays } from '@/lib/activity'
import { isForbidden } from '@/lib/api-error'
import { errorMessage } from '@/lib/auth-api'
import { fill, useCopy } from '@/lib/copy'
import { clock, count, money, shortDate } from '@/lib/format'

const ATTENTION_ICON: Record<AttentionKey, LucideIcon> = {
  refundsFailed: IndianRupee,
  refundsNeeded: IndianRupee,
  emailsStopped: MailWarning,
  returnsRequested: Undo2,
  inboxUnread: MessageCircle,
  outOfStock: PackageX,
  lowStock: PackageMinus,
  mediaFailed: ImageOff,
}

/** The app's page for a count; the rest is done in the admin. */
const ATTENTION_PAGE: Partial<Record<AttentionKey, Href>> = {
  returnsRequested: '/returns',
  inboxUnread: '/inbox',
}

const EVENT_ICON: Record<ActivityEvent['kind'], LucideIcon> = {
  order: ShoppingBag,
  refund_needed: IndianRupee,
  return: Undo2,
  bug_report: Bug,
}

const isInApp = (key: AttentionKey) =>
  key === 'outOfStock' || key === 'lowStock' || key in ATTENTION_PAGE

/** Where a tap on an event goes; the member's own bug report has no page in the app. */
function pageOf(e: ActivityEvent): Href | null {
  if (e.kind === 'order') return { pathname: '/order/[id]', params: { id: e.id } }
  if (e.kind === 'refund_needed') return { pathname: '/order/[id]', params: { id: e.orderId } }
  if (e.kind === 'return') return { pathname: '/return/[id]', params: { id: e.id } }
  return null
}

/** Notifications (Figma V2): what waits for someone, then what happened in the last 7 days. */
export default function NotificationsScreen() {
  // Hooks
  const copy = useCopy(notificationsCopy, notificationsHi)
  const router = useRouter()
  const can = useCan()
  const feed = useActivity()
  const failed = useNdrQueue(can('orders.read'))
  const [refreshing, setRefreshing] = useState(false)

  // Helpers
  const titleOf = (e: ActivityEvent) =>
    e.kind === 'bug_report'
      ? fill(copy.event[e.status], { title: e.title })
      : fill(copy.event[e.kind], { n: e.number })
  const amountOf = (e: ActivityEvent) =>
    e.kind === 'order'
      ? money(e.totalPaise)
      : e.kind === 'refund_needed'
        ? money(e.amountPaise)
        : undefined
  // Stock counts are read with another permission than the Products page itself.
  const pageFor = (key: AttentionKey) => {
    if (key !== 'outOfStock' && key !== 'lowStock') return ATTENTION_PAGE[key]
    return can('products.read')
      ? ({ pathname: '/products', params: { tab: 'low', at: Date.now() } } as const)
      : null
  }

  // Event handlers
  const handleRefresh = async () => {
    setRefreshing(true)
    await Promise.all([feed.refetch(), can('orders.read') ? failed.refetch() : undefined])
    setRefreshing(false)
  }
  const handleOpen = (page: Href | null | undefined) =>
    page ? () => router.navigate(page) : undefined

  // Render logic
  const refused = isForbidden(feed.error)
  const waiting = feed.data ? attentionItems(feed.data.attention) : []
  const need = waiting.length + (failed.data?.pages[0]?.total ?? 0)
  const eyebrow =
    need === 0
      ? copy.eyebrow
      : need === 1
        ? copy.needYouOne
        : fill(copy.needYou, { n: count(need) })
  const days = feed.data ? eventDays(feed.data.events) : []

  return (
    <Screen
      withTabBar={false}
      header={<PageHeader back eyebrow={eyebrow} title={copy.title} />}
      refreshing={refreshing}
      onRefresh={handleRefresh}
    >
      {feed.isPending ? <SkeletonRows rows={5} kind="icon" /> : null}
      {feed.isError ? (
        <ErrorCard
          message={refused ? copy.noAccess : errorMessage(feed.error)}
          onRetry={refused ? undefined : () => feed.refetch()}
        />
      ) : null}
      <FirstNdrCard />
      {waiting.length > 0 ? (
        <>
          <Eyebrow>{copy.attention}</Eyebrow>
          <TrayCard inset="list">
            {waiting.map(({ key, n }, i) => (
              <StaggerItem key={key} index={i}>
                {i > 0 ? <Divider inset /> : null}
                <ActivityRow
                  icon={ATTENTION_ICON[key]}
                  title={n === 1 ? copy[key].one : fill(copy[key].many, { n: count(n) })}
                  body={copy[key].body}
                  meta={isInApp(key) ? undefined : copy.onComputer}
                  onPress={handleOpen(pageFor(key))}
                />
              </StaggerItem>
            ))}
          </TrayCard>
        </>
      ) : null}
      {days.map((d) => (
        <Fragment key={d.key}>
          <Eyebrow>{copy[d.key]}</Eyebrow>
          <TrayCard inset="list">
            {d.events.map((e, i) => (
              <StaggerItem key={`${e.kind}-${e.id}`} index={i}>
                {i > 0 ? <Divider inset /> : null}
                <ActivityRow
                  icon={EVENT_ICON[e.kind]}
                  title={titleOf(e)}
                  body={(e.kind === 'order' && e.customerName) || undefined}
                  value={amountOf(e)}
                  meta={d.key === 'earlier' ? shortDate(e.at) : clock(e.at)}
                  onPress={handleOpen(pageOf(e))}
                />
              </StaggerItem>
            ))}
          </TrayCard>
        </Fragment>
      ))}
      {feed.data && need === 0 && days.length === 0 ? (
        <EmptyCard icon={BellOff} title={copy.empty} body={copy.emptyBody} />
      ) : null}
    </Screen>
  )
}
