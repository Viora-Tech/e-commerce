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
import PageHeader from '@/components/page-header'
import Screen from '@/components/screen'
import SkeletonRows from '@/components/skeleton-rows'
import StaggerItem from '@/components/stagger-item'
import TrayCard from '@/components/tray-card'
import { notificationsHi } from '@/data/hi/notifications'
import { notificationsCopy } from '@/data/notifications'
import { useActivity } from '@/hooks/use-activity'
import { useCan } from '@/hooks/use-member'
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
  outOfStock: '/products',
  lowStock: '/products',
}

const EVENT_ICON: Record<ActivityEvent['kind'], LucideIcon> = {
  order: ShoppingBag,
  refund_needed: IndianRupee,
  return: Undo2,
  bug_report: Bug,
}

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
  const pageFor = (key: AttentionKey) =>
    ATTENTION_PAGE[key] === '/products' && !can('products.read') ? null : ATTENTION_PAGE[key]

  // Event handlers
  const handleRefresh = async () => {
    setRefreshing(true)
    await feed.refetch()
    setRefreshing(false)
  }
  const handleOpen = (page: Href | null | undefined) => (page ? () => router.push(page) : undefined)

  // Render logic
  const refused = isForbidden(feed.error)
  const waiting = feed.data ? attentionItems(feed.data.attention) : []
  const days = feed.data ? eventDays(feed.data.events) : []

  return (
    <Screen
      withTabBar={false}
      header={<PageHeader back eyebrow={copy.eyebrow} title={copy.title} />}
      refreshing={refreshing}
      onRefresh={handleRefresh}
    >
      {feed.isPending ? <SkeletonRows rows={5} /> : null}
      {feed.isError ? (
        <ErrorCard
          message={refused ? copy.noAccess : errorMessage(feed.error)}
          onRetry={refused ? undefined : () => feed.refetch()}
        />
      ) : null}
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
                  meta={ATTENTION_PAGE[key] ? undefined : copy.onComputer}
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
                  value={amountOf(e)}
                  meta={d.key === 'earlier' ? shortDate(e.at) : clock(e.at)}
                  onPress={handleOpen(pageOf(e))}
                />
              </StaggerItem>
            ))}
          </TrayCard>
        </Fragment>
      ))}
      {feed.data && waiting.length === 0 && days.length === 0 ? (
        <EmptyCard icon={BellOff} title={copy.empty} body={copy.emptyBody} />
      ) : null}
    </Screen>
  )
}
