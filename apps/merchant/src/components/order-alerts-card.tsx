import { Linking, Text, View } from 'react-native'
import { alertsCopy } from '@/data/alerts'
import { alertsHi } from '@/data/hi/alerts'
import { useKept } from '@/hooks/use-kept'
import { type PushSettings, useSavePushSettings } from '@/hooks/use-push-settings'
import { pushState, THIS_PHONE } from '@/lib/alert-state'
import { useCopy } from '@/lib/copy'
import { registerForOrderAlerts, sendTestAlert } from '@/lib/order-alerts'
import AlertAmountField from './alert-amount-field'
import Divider from './divider'
import PillButton from './pill-button'
import PressScale from './press-scale'
import SwitchRow from './switch-row'
import TrayCard from './tray-card'

type OrderAlertsCardProps = { saved: PushSettings }

/** Order alerts (Figma V2): on/off, Sound, Only orders above and a test, saved for this phone. */
export default function OrderAlertsCard({ saved }: OrderAlertsCardProps) {
  // Hooks
  const copy = useCopy(alertsCopy, alertsHi)
  const save = useSavePushSettings()
  const push = useKept(pushState, THIS_PHONE)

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

  const handleTryAgain = () => {
    registerForOrderAlerts(copy).then((result) => pushState.update(THIS_PHONE, () => result))
  }

  // Render logic
  const off = !saved.alertsOn

  return (
    <TrayCard gapClass="gap-3.5">
      {push === 'denied' ? (
        <PressScale
          accessibilityRole="button"
          onPress={handleOpenSettings}
          className="min-h-11 justify-center gap-0.5"
        >
          <Text className="font-body text-note text-bad">{copy.blocked}</Text>
          <Text className="font-body-medium text-note text-ink underline">{copy.openSettings}</Text>
        </PressScale>
      ) : null}
      {push === 'expoGo' ? (
        <Text className="font-body text-note text-muted">{copy.expoGo}</Text>
      ) : null}
      {push === 'failed' ? (
        <PressScale
          accessibilityRole="button"
          onPress={handleTryAgain}
          className="min-h-11 justify-center gap-0.5"
        >
          <Text className="font-body text-note text-bad">{copy.notRegistered}</Text>
          <Text className="font-body-medium text-note text-ink underline">{copy.tryAgain}</Text>
        </PressScale>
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
