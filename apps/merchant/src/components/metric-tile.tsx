import { Text, View } from 'react-native'
import AnimatedNumber from './animated-number'
import ChangeChip from './change-chip'
import TrayCard from './tray-card'

type MetricTileProps = {
  label: string
  value: number
  format: (value: number) => string
  change: number | null
  changeFormat?: (signed: string) => string
}

/** A small card with one number and its change (Figma V2 Analytics tiles). */
export default function MetricTile({
  label,
  value,
  format,
  change,
  changeFormat,
}: MetricTileProps) {
  return (
    <View className="min-w-[8.5rem] flex-1">
      <TrayCard gapClass="gap-1.5">
        <Text numberOfLines={1} className="font-body text-small text-muted">
          {label}
        </Text>
        <AnimatedNumber
          value={value}
          format={format}
          numberOfLines={1}
          adjustsFontSizeToFit
          className="font-body-semibold text-stat tracking-name text-ink"
        />
        <View className="min-h-6 flex-row">
          <ChangeChip change={change} format={changeFormat} />
        </View>
      </TrayCard>
    </View>
  )
}
