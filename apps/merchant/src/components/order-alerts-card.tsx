import * as Notifications from 'expo-notifications'
import { useEffect, useState } from 'react'
import { Linking, Pressable, Switch, Text, TextInput, View } from 'react-native'
import Divider from '@/components/divider'
import Eyebrow from '@/components/eyebrow'
import PillButton from '@/components/pill-button'
import TrayCard from '@/components/tray-card'
import { alertsCopy } from '@/data/alerts'
import { alertsHi } from '@/data/hi/alerts'
import { type PushSettings, usePushSettings, useSavePushSettings } from '@/hooks/use-push-settings'
import { useCopy } from '@/lib/copy'
import { sendTestAlert } from '@/lib/order-alerts'
import { colors } from '@/lib/theme'

type SwitchRowProps = {
  label: string
  body: string
  value: boolean
  disabled?: boolean
  onChange: (value: boolean) => void
}

const TRACK = { false: colors.faint, true: colors.ink } as const

/** "1,500" or "1500" typed -> 150000 paise; empty -> null (every order). */
function toPaise(text: string): number | null {
  const rupees = Number.parseInt(text.replace(/[^\d]/g, ''), 10)
  return Number.isFinite(rupees) && rupees > 0 ? rupees * 100 : null
}

const toRupeesText = (paise: number | null) => (paise ? String(Math.round(paise / 100)) : '')

/** Store tab › Order alerts: on/off, Sound, and Only orders above ₹X, saved for this phone. */
export default function OrderAlertsCard() {
  // Hooks
  const copy = useCopy(alertsCopy, alertsHi)
  const { data: saved } = usePushSettings()
  const save = useSavePushSettings()
  const [amount, setAmount] = useState('')
  const [blocked, setBlocked] = useState(false)

  useEffect(() => {
    setAmount(toRupeesText(saved?.minTotalPaise ?? null))
  }, [saved?.minTotalPaise])

  useEffect(() => {
    Notifications.getPermissionsAsync()
      .then((p) => setBlocked(p.status === 'denied'))
      .catch(() => undefined)
  }, [])

  // Helpers
  const persist = (next: Partial<PushSettings>) => {
    if (!saved) return
    save.mutate({
      alertsOn: next.alertsOn ?? saved.alertsOn,
      soundOn: next.soundOn ?? saved.soundOn,
      minTotalPaise: next.minTotalPaise === undefined ? saved.minTotalPaise : next.minTotalPaise,
    })
  }

  // Event handlers
  const handleAmountDone = () => {
    const paise = toPaise(amount)
    setAmount(toRupeesText(paise))
    if (paise !== saved?.minTotalPaise) persist({ minTotalPaise: paise })
  }

  const handleTest = () => {
    sendTestAlert({ title: copy.testTitle, body: copy.testText }).catch(() => undefined)
  }

  const handleOpenSettings = () => {
    Linking.openSettings().catch(() => undefined)
  }

  // Early returns
  if (!saved) return null

  // Render logic
  const off = !saved.alertsOn

  return (
    <TrayCard inset="content" gapClass="gap-3">
      <Eyebrow>{copy.eyebrow}</Eyebrow>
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
      <View className={`flex-row items-center gap-3 ${off ? 'opacity-50' : ''}`}>
        <View className="min-w-0 flex-1 gap-0.5">
          <Text className="font-body-medium text-row text-ink">{copy.minAmount}</Text>
          <Text className="font-body text-note text-muted">{copy.minAmountBody}</Text>
        </View>
        <View className="w-28 flex-row items-center rounded-full bg-canvas px-3.5 py-2.5">
          <Text className="font-body text-row text-muted">{copy.rupee}</Text>
          <TextInput
            value={amount}
            onChangeText={setAmount}
            onBlur={handleAmountDone}
            onSubmitEditing={handleAmountDone}
            editable={!off}
            keyboardType="number-pad"
            returnKeyType="done"
            maxLength={8}
            placeholder={copy.minAmountPlaceholder}
            placeholderTextColor={colors.faint}
            className="ml-1 min-w-0 flex-1 font-body text-row text-ink"
          />
        </View>
      </View>
      <Divider />
      <View className="gap-2">
        <Text className="font-body text-note text-muted">{copy.testBody}</Text>
        <PillButton label={copy.testButton} tone="light" haptic onPress={handleTest} />
      </View>
      {save.isError ? (
        <Text className="font-body text-note text-bad">{copy.saveFailed}</Text>
      ) : null}
    </TrayCard>
  )
}

/** One labelled switch row. */
function SwitchRow({ label, body, value, disabled = false, onChange }: SwitchRowProps) {
  return (
    <View className={`flex-row items-center gap-3 ${disabled ? 'opacity-50' : ''}`}>
      <View className="min-w-0 flex-1 gap-0.5">
        <Text className="font-body-medium text-row text-ink">{label}</Text>
        <Text className="font-body text-note text-muted">{body}</Text>
      </View>
      <Switch
        accessibilityLabel={label}
        value={value}
        disabled={disabled}
        onValueChange={onChange}
        trackColor={TRACK}
        thumbColor={colors.white}
        ios_backgroundColor={colors.faint}
      />
    </View>
  )
}
