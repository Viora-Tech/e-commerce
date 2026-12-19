import { useRouter } from 'expo-router'
import { BellRing, Languages, LogOut, MessageCircle, Truck, Users } from 'lucide-react-native'
import { Alert } from 'react-native'
import AppearanceCard from '@/components/appearance-card'
import Divider from '@/components/divider'
import MenuRow from '@/components/menu-row'
import PageHeader from '@/components/page-header'
import Screen from '@/components/screen'
import StoreHeroCard from '@/components/store-hero-card'
import TrayCard from '@/components/tray-card'
import { alertsCopy } from '@/data/alerts'
import { commonCopy } from '@/data/common'
import { alertsHi } from '@/data/hi/alerts'
import { commonHi } from '@/data/hi/common'
import { inboxHi } from '@/data/hi/inbox'
import { storeHi } from '@/data/hi/store'
import { inboxCopy } from '@/data/inbox'
import { storeCopy } from '@/data/store'
import { useAuth } from '@/hooks/use-auth'
import { useCustomerCount } from '@/hooks/use-customer-count'
import { useInboxCounts } from '@/hooks/use-inbox'
import { useCan } from '@/hooks/use-member'
import { usePushSettings } from '@/hooks/use-push-settings'
import { useStores } from '@/hooks/use-stores'
import { fill, useCopy } from '@/lib/copy'
import { count } from '@/lib/format'
import { setLocale, useLocale } from '@/lib/locale'

/** Store tab (Figma V2): the open store (tap to switch), customers, alerts, look and sign out. */
export default function StoreScreen() {
  // Hooks
  const copy = useCopy(storeCopy, storeHi)
  const common = useCopy(commonCopy, commonHi)
  const alerts = useCopy(alertsCopy, alertsHi)
  const router = useRouter()
  const locale = useLocale()
  const { signOut } = useAuth()
  const stores = useStores()
  const customers = useCustomerCount()
  const can = useCan()
  const chats = useCopy(inboxCopy, inboxHi)
  // Refused when the Inbox app is not installed: the row stays away then.
  const inbox = useInboxCounts(can('inbox.read'))
  const push = usePushSettings()

  // Event handlers
  const handleLanguage = () => {
    setLocale(locale === 'hi' ? 'en' : 'hi').catch(() => undefined)
  }

  const handleSignOut = () => {
    Alert.alert(copy.signOut, copy.signOutBody, [
      { text: common.cancel, style: 'cancel' },
      { text: copy.signOut, style: 'destructive', onPress: () => signOut() },
    ])
  }

  // Render logic
  const active = stores.data?.stores.find(
    (s) => s.organizationId === stores.data?.activeOrganizationId,
  )
  const role =
    active?.role === 'owner' ? copy.owner : active?.role === 'admin' ? copy.admin : copy.member

  const total = stores.data?.stores.length ?? 0
  const alertsMeta = !push.data
    ? undefined
    : !push.data.alertsOn
      ? alerts.off
      : push.data.soundOn
        ? alerts.onWithSound
        : alerts.onSilent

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
          </>
        ) : null}
        <MenuRow
          icon={BellRing}
          label={alerts.orderAlerts}
          meta={alertsMeta}
          onPress={() => router.push('/order-alerts')}
        />
      </TrayCard>
      <AppearanceCard />
      <TrayCard inset="list">
        <MenuRow
          icon={Languages}
          label={copy.language}
          meta={copy.languageValue}
          onPress={handleLanguage}
        />
        <Divider inset />
        <MenuRow icon={LogOut} label={copy.signOut} onPress={handleSignOut} />
      </TrayCard>
    </Screen>
  )
}
