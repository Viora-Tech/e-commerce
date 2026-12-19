import * as Notifications from 'expo-notifications'
import { useEffect, useState } from 'react'
import { Linking, Pressable, Text, View } from 'react-native'
import { alertsCopy } from '@/data/alerts'
import { alertsHi } from '@/data/hi/alerts'
import { type PushSettings, useSavePushSettings } from '@/hooks/use-push-settings'
import { useCopy } from '@/lib/copy'
import { sendTestAlert } from '@/lib/order-alerts'
import AlertAmountField from './alert-amount-field'
import Divider from './divider'
import PillButton from './pill-button'
import SwitchRow from './switch-row'
import TrayCard from './tray-card'

type OrderAlertsCardProps = { saved: PushSettings }

/** Order alerts (Figma V2): on/off, Sound, Only orders above and a test, saved for this phone. */
export default function OrderAlertsCard({ saved }: OrderAlertsCardProps) {
  // Hooks
  const copy = useCopy(alertsCopy, alertsHi)
  const save = useSavePushSettings()
  const [blocked, setBlocked] = useState(false)

  useEffect(() => {
    Notifications.getPermissionsAsync()
      .then((p) => setBlocked(p.status === 'denied'))
      .catch(() => undefined)
  }, [])

  // Helpers
  const persist = (next: Partial<PushSettings>) => {
    save.mutate({
      alertsOn: next.alertsOn ?? saved.alertsOn,
      soundOn: next.soundOn ?? saved.soundOn,
      minTotalPaise: next.minTotalPaise === undefined ? saved.minTotalPaise : next.minTotalPaise,
    })
  }

  // Event handlers
  const handleTest = () => {
    sendTestAlert({ title: copy.testTitle, body: copy.testText }).catch(() => undefined)
  }

  const handleOpenSettings = () => {
    Linking.openSettings().catch(() => undefined)
  }

  // Render logic
  const off = !saved.alertsOn

  return (
    <TrayCard gapClass="gap-3.5">
      {blocked ? (
        <Pressable accessibilityRole="button" onPress={handleOpenSettings} className="gap-0.5">
          <Text className="font-body text-note text-bad">{copy.blocked}</Text>
          <Text className="font-body-medium text-note text-ink underline">{copy.openSettings}</Text>
        </Pressable>
      ) : null}
      <SwitchRow
        label={copy.orderAlerts}
        body={copy.orderAlertsBody}
        value={saved.alertsOn}
        onChange={(alertsOn) => persist({ alertsOn })}
      />
      <Divider />
      <SwitchRow
        label={copy.sound}
        body={copy.soundBody}
        value={saved.soundOn}
        disabled={off}
        onChange={(soundOn) => persist({ soundOn })}
      />
      <Divider />
      <AlertAmountField
        value={saved.minTotalPaise}
        disabled={off}
        onSave={(minTotalPaise) => persist({ minTotalPaise })}
      />
      <Divider />
      <View className="flex-row items-center gap-3">
        <Text className="min-w-0 flex-1 font-body text-note text-muted">{copy.testBody}</Text>
        <PillButton label={copy.testButton} tone="light" size="small" haptic onPress={handleTest} />
      </View>
      {save.isError ? (
        <Text className="font-body text-note text-bad">{copy.saveFailed}</Text>
      ) : null}
    </TrayCard>
  )
}
