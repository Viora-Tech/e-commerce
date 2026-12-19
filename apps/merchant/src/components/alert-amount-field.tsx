import { X } from 'lucide-react-native'
import { useEffect, useState } from 'react'
import { Text, TextInput, View } from 'react-native'
import { alertsCopy } from '@/data/alerts'
import { alertsHi } from '@/data/hi/alerts'
import { useTheme } from '@/hooks/use-theme'
import { useCopy } from '@/lib/copy'
import { money } from '@/lib/format'
import { ICON_STROKE } from '@/lib/theme'
import PressScale from './press-scale'

type AlertAmountFieldProps = {
  /** The saved amount in paise; null means every order. */
  value: number | null
  disabled: boolean
  onSave: (paise: number | null) => void
}

/** The quick choices under the field, in paise; null is "Any". */
const QUICK = [50_000, 99_900, 200_000, null]

/** "1,500" or "1500" typed -> 150000 paise; empty -> null (every order). */
function toPaise(text: string): number | null {
  const rupees = Number.parseInt(text.replace(/[^\d]/g, ''), 10)
  return Number.isFinite(rupees) && rupees > 0 ? rupees * 100 : null
}

const toRupeesText = (paise: number | null) => (paise ? String(Math.round(paise / 100)) : '')

/** Order alerts › Only orders above: type an amount or tap a quick one; saved at once. */
export default function AlertAmountField({ value, disabled, onSave }: AlertAmountFieldProps) {
  // Hooks
  const copy = useCopy(alertsCopy, alertsHi)
  const { scheme, colors } = useTheme()
  const [amount, setAmount] = useState(toRupeesText(value))

  useEffect(() => {
    setAmount(toRupeesText(value))
  }, [value])

  // Helpers
  const save = (paise: number | null) => {
    setAmount(toRupeesText(paise))
    if (paise !== value) onSave(paise)
  }

  // Event handlers
  const handleDone = () => save(toPaise(amount))

  return (
    <View className={`gap-3 ${disabled ? 'opacity-50' : ''}`}>
      <View className="gap-0.5">
        <Text className="font-body-medium text-row text-ink">{copy.minAmount}</Text>
        <Text className="font-body text-note text-muted">{copy.minAmountBody}</Text>
      </View>
      <View className="min-h-12 flex-row items-center rounded-tile border-[0.09375rem] border-faint bg-surface pl-4">
        <Text className="font-body-medium text-lead text-muted">{copy.rupee}</Text>
        <TextInput
          accessibilityLabel={copy.minAmount}
          value={amount}
          onChangeText={setAmount}
          onBlur={handleDone}
          onSubmitEditing={handleDone}
          editable={!disabled}
          keyboardType="number-pad"
          keyboardAppearance={scheme}
          returnKeyType="done"
          maxLength={8}
          placeholder={copy.minAmountPlaceholder}
          placeholderTextColor={colors.muted}
          className="ml-1.5 min-w-0 flex-1 py-3 font-body-medium text-lead text-ink"
        />
        {amount ? (
          <PressScale
            accessibilityRole="button"
            accessibilityLabel={copy.clearAmount}
            disabled={disabled}
            onPress={() => save(null)}
            className="size-12 items-center justify-center"
          >
            <X size={16} color={colors.muted} strokeWidth={ICON_STROKE} />
          </PressScale>
        ) : null}
      </View>
      <View className="flex-row flex-wrap gap-1.5">
        {QUICK.map((paise) => {
          const on = paise === value
          return (
            <PressScale
              key={paise ?? 'any'}
              accessibilityRole="button"
              accessibilityState={{ selected: on, disabled }}
              disabled={disabled}
              onPress={() => save(paise)}
              className={`min-h-11 items-center justify-center rounded-full px-3.5 ${on ? 'bg-strong' : 'bg-chip'}`}
            >
              <Text className={`font-body-medium text-note ${on ? 'text-on-strong' : 'text-ink'}`}>
                {paise === null ? copy.anyAmount : money(paise)}
              </Text>
            </PressScale>
          )
        })}
      </View>
    </View>
  )
}
