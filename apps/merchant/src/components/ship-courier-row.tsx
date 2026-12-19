import { Check } from 'lucide-react-native'
import { Text, View } from 'react-native'
import { shipHi } from '@/data/hi/ship'
import { shipCopy } from '@/data/ship'
import { useTheme } from '@/hooks/use-theme'
import { fill, useCopy } from '@/lib/copy'
import { money, shortDate } from '@/lib/format'
import { CARD_PRESS_SCALE } from '@/lib/motion'
import { insuranceAdds, isBookable, rowPrice } from '@/lib/ship-flow'
import type { CourierRow } from '@/lib/shipment-types'
import { ICON_STROKE } from '@/lib/theme'
import PressScale from './press-scale'
import StatusChip from './status-chip'

type ShipCourierRowProps = {
  row: CourierRow
  insured: boolean
  on: boolean
  onPick: () => void
}

/** One courier service: its price, when it arrives, its badges, or why it cannot take the parcel. */
export default function ShipCourierRow({ row, insured, on, onPick }: ShipCourierRowProps) {
  // Hooks
  const copy = useCopy(shipCopy, shipHi)
  const { colors } = useTheme()

  // Render logic
  const open = isBookable(row)
  const price = rowPrice(row, insured)
  const badges = row.chosenAtCheckout ? (['chosen', ...row.badges] as const) : row.badges
  const facts = row.problem
    ? (row.problemDetail ?? copy.problems[row.problem])
    : [
        row.deliveryBy ? fill(copy.by, { date: shortDate(`${row.deliveryBy}T06:00:00Z`) }) : null,
        insured && insuranceAdds(row) === null ? copy.insuranceUnknown : null,
      ]
        .filter(Boolean)
        .join(' · ')

  return (
    <PressScale
      scale={CARD_PRESS_SCALE}
      accessibilityRole="radio"
      accessibilityState={{ checked: on, disabled: !open }}
      disabled={!open}
      onPress={onPick}
      className={`flex-row items-center gap-3 rounded-field p-3 active:bg-chip ${open ? '' : 'opacity-50'}`}
    >
      <View
        className={`size-6 items-center justify-center rounded-full ${on ? 'bg-accent' : 'bg-chip'}`}
      >
        {on ? <Check size={14} color={colors['on-accent']} strokeWidth={ICON_STROKE} /> : null}
      </View>
      <View className="min-w-0 flex-1 gap-0.5">
        <View className="flex-row items-baseline gap-3">
          <Text numberOfLines={2} className="min-w-0 flex-1 font-body-medium text-row text-ink">
            {row.providerLabel}
          </Text>
          {open ? (
            <Text className="font-body-semibold text-row tracking-name text-ink">
              {price === null ? copy.noPrice : money(price)}
            </Text>
          ) : null}
        </View>
        {facts ? <Text className="font-body text-small text-muted">{facts}</Text> : null}
        {open && badges.length > 0 ? (
          <View className="flex-row flex-wrap gap-1.5 pt-1">
            {badges.map((b) => (
              <StatusChip
                key={b}
                tone={b === 'chosen' ? 'ok' : 'idle'}
                dot={b === 'chosen'}
                label={copy.badges[b]}
              />
            ))}
          </View>
        ) : null}
      </View>
    </PressScale>
  )
}
