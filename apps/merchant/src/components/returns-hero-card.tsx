import { Undo2 } from 'lucide-react-native'
import { Text, View } from 'react-native'
import { returnsHi } from '@/data/hi/returns'
import { returnsCopy } from '@/data/returns'
import { useCopy } from '@/lib/copy'
import { count } from '@/lib/format'
import AnimatedNumber from './animated-number'
import IconTile from './icon-tile'
import StatStrip from './stat-strip'
import TrayCard from './tray-card'

type ReturnsHeroCardProps = { toDecide: number; coming: number; arrived: number }

/** What the returns wait for (Figma V2 hero): decisions first, then parcels to settle. */
export default function ReturnsHeroCard({ toDecide, coming, arrived }: ReturnsHeroCardProps) {
  // Hooks
  const { hero: copy } = useCopy(returnsCopy, returnsHi)

  // Render logic
  const deciding = toDecide > 0 || arrived === 0
  const big = deciding ? toDecide : arrived
  const stats = [
    { key: 'decide', value: count(toDecide), label: copy.toDecide },
    { key: 'coming', value: count(coming), label: copy.coming },
    { key: 'arrived', value: count(arrived), label: copy.arrived },
  ]

  return (
    <TrayCard
      inset="hero"
      gapClass="gap-2"
      edge={big > 0 ? copy.edge : undefined}
      strip={<StatStrip stats={stats} />}
    >
      <View className="flex-row items-center gap-3">
        <IconTile icon={Undo2} tone="raised" />
        <Text className="min-w-0 flex-1 font-body-medium text-body text-muted">
          {deciding ? copy.decide : copy.settle}
        </Text>
      </View>
      <AnimatedNumber
        value={big}
        format={count}
        className="font-body-semibold text-hero tracking-hero text-ink"
      />
    </TrayCard>
  )
}
