import { useRouter } from 'expo-router'
import {
  BellRing,
  ChartColumn,
  MessageCircle,
  ScanBarcode,
  Settings,
  SlidersHorizontal,
  TicketPercent,
  Truck,
  Undo2,
  Users,
} from 'lucide-react-native'
import AppearanceCard from '@/components/appearance-card'
import Divider from '@/components/divider'
import IconButton from '@/components/icon-button'
import MenuRow from '@/components/menu-row'
import PageHeader from '@/components/page-header'
import Screen from '@/components/screen'
import StoreHeroCard from '@/components/store-hero-card'
import TrayCard from '@/components/tray-card'
import { alertsCopy } from '@/data/alerts'
import { alertsHi } from '@/data/hi/alerts'
import { inboxHi } from '@/data/hi/inbox'
import { storeHi } from '@/data/hi/store'
import { inboxCopy } from '@/data/inbox'
import { storeCopy } from '@/data/store'
import { useAlertsMeta } from '@/hooks/use-alerts-meta'
import { useCustomerCount } from '@/hooks/use-customer-count'
import { useDiscountStats } from '@/hooks/use-discounts'
import { useInboxCounts } from '@/hooks/use-inbox'
import { useCan } from '@/hooks/use-member'
import { useReturnCounts } from '@/hooks/use-returns'
import { useShipmentCounts } from '@/hooks/use-shipments'
import { useLiveThemeName } from '@/hooks/use-store-origin'
import { useStores } from '@/hooks/use-stores'
import { fill, useCopy } from '@/lib/copy'
import { count } from '@/lib/format'

/** Store tab (Figma V2): the open store (tap to switch) and the pages outside the tabs. */
export default function StoreScreen() {
  // Hooks
  const copy = useCopy(storeCopy, storeHi)
  const alerts = useCopy(alertsCopy, alertsHi)
  const router = useRouter()
  const stores = useStores()
  const customers = useCustomerCount()
  const can = useCan()
  const chats = useCopy(inboxCopy, inboxHi)
  // Refused when the Inbox app is not installed: the row stays away then.
  const inbox = useInboxCounts(can('inbox.read'))
  const alertsMeta = useAlertsMeta()
  const theme = useLiveThemeName(can('online_store.read'))
  const parcels = useShipmentCounts(can('orders.read'))
  const returns = useReturnCounts(can('orders.read'))
  const discounts = useDiscountStats(can('discounts.read'))

  // Helpers
  const meta = (words: string, n: number | undefined) =>
    n ? fill(words, { n: count(n) }) : undefined

  // Render logic
  const active = stores.data?.stores.find(
    (s) => s.organizationId === stores.data?.activeOrganizationId,
  )
  const role =
    active?.role === 'owner' ? copy.owner : active?.role === 'admin' ? copy.admin : copy.member

  const p = parcels.data
  const r = returns.data
  const total = stores.data?.stores.length ?? 0

  return (
    <Screen
      header={
        <PageHeader
          eyebrow={active?.slug}
          title={copy.title}
          action={
            <IconButton
              icon={SlidersHorizontal}
              label={copy.openSettings}
              onPress={() => router.push('/settings')}
            />
          }
        />
      }
    >
      {active ? (
        <StoreHeroCard
          name={active.name}
          logo={active.logo}
          edge={copy.online}
          sub={theme.data ? fill(copy.theme, { name: theme.data }) : role}
          switchLabel={copy.switchStore}
          switchMeta={total === 1 ? copy.storeOne : fill(copy.storeCount, { n: total })}
          onPress={() => router.push('/stores')}
        />
      ) : null}
      <TrayCard inset="list">
        {inbox.data ? (
          <>
            <MenuRow
              icon={MessageCircle}
              label={copy.rows.inbox}
              meta={
                inbox.data.unread > 0
                  ? fill(chats.unreadMeta, { n: count(inbox.data.unread) })
                  : undefined
              }
              onPress={() => router.push('/inbox')}
            />
            <Divider inset />
          </>
        ) : null}
        <MenuRow
          icon={Users}
          label={copy.rows.customers}
          meta={customers.data === undefined ? undefined : count(customers.data)}
          onPress={() => router.push('/customers')}
        />
        <Divider inset />
        {can('orders.read') ? (
          <>
            <MenuRow
              icon={Truck}
              label={copy.rows.shipments}
              meta={meta(copy.needAction, p && p.needsAttention + p.booked)}
              onPress={() => router.push('/shipments')}
            />
            <Divider inset />
            <MenuRow
              icon={Undo2}
              label={copy.rows.returns}
              meta={meta(copy.openReturns, r && r.requested + r.inProgress + r.received)}
              onPress={() => router.push('/returns')}
            />
            <Divider inset />
          </>
        ) : null}
        {can('inventory.read') ? (
          <>
            <MenuRow
              icon={ScanBarcode}
              label={copy.rows.serials}
              onPress={() => router.push('/serials')}
            />
            <Divider inset />
          </>
        ) : null}
        {can('analytics.read') ? (
          <>
            <MenuRow
              icon={ChartColumn}
              label={copy.rows.analytics}
              onPress={() => router.push('/analytics')}
            />
            <Divider inset />
          </>
        ) : null}
        {can('discounts.read') ? (
          <>
            <MenuRow
              icon={TicketPercent}
              label={copy.rows.discounts}
              meta={meta(copy.liveDiscounts, discounts.data?.active)}
              onPress={() => router.push('/discounts')}
            />
            <Divider inset />
          </>
        ) : null}
        <MenuRow
          icon={BellRing}
          label={alerts.orderAlerts}
          meta={alertsMeta}
          onPress={() => router.push('/order-alerts')}
        />
        <Divider inset />
        <MenuRow
          icon={Settings}
          label={copy.rows.settings}
          onPress={() => router.push('/settings')}
        />
      </TrayCard>
      <AppearanceCard />
    </Screen>
  )
}
