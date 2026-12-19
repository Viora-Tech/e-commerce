import { useRouter } from 'expo-router'
import {
  BellRing,
  ChartColumn,
  MessageCircle,
  ScanBarcode,
  Settings,
  TicketPercent,
  Truck,
  Undo2,
  Users,
} from 'lucide-react-native'
import Divider from '@/components/divider'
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
import { useInboxCounts } from '@/hooks/use-inbox'
import { useCan } from '@/hooks/use-member'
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

  // Render logic
  const active = stores.data?.stores.find(
    (s) => s.organizationId === stores.data?.activeOrganizationId,
  )
  const role =
    active?.role === 'owner' ? copy.owner : active?.role === 'admin' ? copy.admin : copy.member

  const total = stores.data?.stores.length ?? 0

  return (
    <Screen header={<PageHeader eyebrow={active?.slug} title={copy.title} />}>
      {active ? (
        <StoreHeroCard
          name={active.name}
          logo={active.logo}
          edge={copy.online}
          sub={role}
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
              onPress={() => router.push('/shipments')}
            />
            <Divider inset />
            <MenuRow
              icon={Undo2}
              label={copy.rows.returns}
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
    </Screen>
  )
}
