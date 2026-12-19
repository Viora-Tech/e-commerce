import { useQueryClient } from '@tanstack/react-query'
import Constants from 'expo-constants'
import { useRouter } from 'expo-router'
import { BellRing, Languages } from 'lucide-react-native'
import { useState } from 'react'
import { Alert, Text } from 'react-native'
import AccountCard from '@/components/account-card'
import AppearanceCard from '@/components/appearance-card'
import Divider from '@/components/divider'
import Eyebrow from '@/components/eyebrow'
import MenuRow from '@/components/menu-row'
import PageHeader from '@/components/page-header'
import PillButton from '@/components/pill-button'
import Screen from '@/components/screen'
import TrayCard from '@/components/tray-card'
import { alertsCopy } from '@/data/alerts'
import { commonCopy } from '@/data/common'
import { alertsHi } from '@/data/hi/alerts'
import { commonHi } from '@/data/hi/common'
import { settingsHi } from '@/data/hi/settings'
import { storeHi } from '@/data/hi/store'
import { settingsCopy } from '@/data/settings'
import { storeCopy } from '@/data/store'
import { useAlertsMeta } from '@/hooks/use-alerts-meta'
import { useAuth } from '@/hooks/use-auth'
import { fill, useCopy } from '@/lib/copy'
import { setLocale, useLocale } from '@/lib/locale'

/** Settings (Figma V2): the signed-in member, what is set on this phone, and sign out. */
export default function SettingsScreen() {
  // Hooks
  const copy = useCopy(settingsCopy, settingsHi)
  const store = useCopy(storeCopy, storeHi)
  const alerts = useCopy(alertsCopy, alertsHi)
  const common = useCopy(commonCopy, commonHi)
  const router = useRouter()
  const client = useQueryClient()
  const locale = useLocale()
  const alertsMeta = useAlertsMeta()
  const { signOut } = useAuth()
  const [refreshing, setRefreshing] = useState(false)

  // Event handlers
  const handleRefresh = async () => {
    setRefreshing(true)
    await client.refetchQueries({ type: 'active' })
    setRefreshing(false)
  }
  const handleLanguage = () => {
    setLocale(locale === 'hi' ? 'en' : 'hi').catch(() => undefined)
  }
  const handleSignOut = () => {
    Alert.alert(store.signOut, store.signOutBody, [
      { text: common.cancel, style: 'cancel' },
      { text: store.signOut, style: 'destructive', onPress: () => signOut() },
    ])
  }

  // Render logic
  const version = Constants.expoConfig?.version

  return (
    <Screen
      withTabBar={false}
      header={<PageHeader back title={copy.title} />}
      refreshing={refreshing}
      onRefresh={handleRefresh}
    >
      <AccountCard />
      <Eyebrow>{copy.onThisPhone}</Eyebrow>
      <TrayCard inset="list">
        <MenuRow
          icon={BellRing}
          label={alerts.orderAlerts}
          meta={alertsMeta}
          onPress={() => router.push('/order-alerts')}
        />
        <Divider inset />
        <MenuRow
          icon={Languages}
          label={store.language}
          meta={store.languageValue}
          onPress={handleLanguage}
        />
      </TrayCard>
      <AppearanceCard />
      <PillButton label={store.signOut} tone="danger" onPress={handleSignOut} />
      {version ? (
        <Text className="text-center font-body text-small text-muted">
          {fill(copy.version, { v: version })}
        </Text>
      ) : null}
    </Screen>
  )
}
