import { Check, ChevronDown, ChevronUp } from 'lucide-react-native'
import { useState } from 'react'
import { Text, View } from 'react-native'
import { useTheme } from '@/hooks/use-theme'
import { CARD_PRESS_SCALE } from '@/lib/motion'
import { ICON_STROKE } from '@/lib/theme'
import PressScale from './press-scale'

type PickFieldProps<T extends string> = {
  label: string
  options: { value: T; label: string }[]
  value: T
  disabled?: boolean
  onChange: (value: T) => void
}

/**
 * A question whose answers stay folded: one row shows the picked one, a tap opens the rest under
 * it. It opens in place, not in a sheet, so it also works inside one.
 */
export default function PickField<T extends string>({
  label,
  options,
  value,
  disabled = false,
  onChange,
}: PickFieldProps<T>) {
  // Hooks
  const { colors } = useTheme()
  const [open, setOpen] = useState(false)

  // Event handlers
  const handlePick = (next: T) => () => {
    setOpen(false)
    if (next !== value) onChange(next)
  }

  // Render logic
  const picked = options.find((o) => o.value === value)?.label ?? ''
  const Arrow = open ? ChevronUp : ChevronDown

  return (
    <View className="gap-2">
      <Text className="font-body-medium text-note text-ink">{label}</Text>
      <View className="rounded-tile bg-chip">
        <PressScale
          scale={CARD_PRESS_SCALE}
          accessibilityRole="button"
          accessibilityLabel={`${label}: ${picked}`}
          accessibilityState={{ expanded: open, disabled }}
          disabled={disabled}
          onPress={() => setOpen(!open)}
          className="min-h-[3.25rem] flex-row items-center gap-3 px-3.5"
        >
          <Text numberOfLines={1} className="min-w-0 flex-1 font-body-semibold text-row text-ink">
            {picked}
          </Text>
          <Arrow size={18} color={colors.muted} strokeWidth={ICON_STROKE} />
        </PressScale>
        {open ? (
          <View accessibilityRole="radiogroup" className="px-1.5 pb-1.5">
            {options.map((o) => {
              const on = o.value === value
              return (
                <PressScale
                  key={o.value}
                  scale={CARD_PRESS_SCALE}
                  accessibilityRole="radio"
                  accessibilityState={{ selected: on }}
                  onPress={handlePick(o.value)}
                  className={`min-h-11 flex-row items-center gap-3 rounded-tile px-3 ${on ? 'bg-surface' : ''}`}
                >
                  <Text className="min-w-0 flex-1 font-body-medium text-body text-ink">
                    {o.label}
                  </Text>
                  {on ? <Check size={18} color={colors.ink} strokeWidth={ICON_STROKE} /> : null}
                </PressScale>
              )
            })}
          </View>
        ) : null}
      </View>
    </View>
  )
}
