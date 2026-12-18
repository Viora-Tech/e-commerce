import { useRouter } from 'expo-router'
import { Languages, LogOut, Users } from 'lucide-react-native'
import { Alert } from 'react-native'
import Divider from '@/components/divider'
import MenuRow from '@/components/menu-row'
import OrderAlertsCard from '@/components/order-alerts-card'
import PageHeader from '@/components/page-header'
import Screen from '@/components/screen'
import StoreHeroCard from '@/components/store-hero-card'
import TrayCard from '@/components/tray-card'
import { commonCopy } from '@/data/common'
import { commonHi } from '@/data/hi/common'
import { storeHi } from '@/data/hi/store'
import { storeCopy } from '@/data/store'
import { useAuth } from '@/hooks/use-auth'
import { useStores } from '@/hooks/use-stores'
import { useCopy } from '@/lib/copy'
import { setLocale, useLocale } from '@/lib/locale'

/** Store tab (Figma P6): the open store (tap to switch), customers, language and sign out. */
export default function StoreScreen() {
  // Hooks
  const copy = useCopy(storeCopy, storeHi)
  const common = useCopy(commonCopy, commonHi)
  const router = useRouter()
  const locale = useLocale()
  const { signOut } = useAuth()
  const stores = useStores()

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

  return (
    <Screen header={<PageHeader eyebrow={active?.slug} title={copy.title} />}>
      {active ? (
        <StoreHeroCard
          name={active.name}
          sub={`${copy.online} · ${role}`}
          onPress={() => router.push('/stores')}
        />
      ) : null}
      <TrayCard inset="list">
        <MenuRow
          icon={Users}
          label={copy.rows.customers}
          onPress={() => router.push('/customers')}
        />
      </TrayCard>
      <OrderAlertsCard />
      <TrayCard inset="list">
        <MenuRow
          icon={Languages}
          label={copy.language}
          meta={copy.languageValue}
          onPress={handleLanguage}
        />
        <Divider />
        <MenuRow icon={LogOut} label={copy.signOut} onPress={handleSignOut} />
      </TrayCard>
    </Screen>
  )
}
