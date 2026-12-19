import { X } from 'lucide-react-native'
import { Text, View } from 'react-native'
import { serialsHi } from '@/data/hi/serials'
import { serialsCopy } from '@/data/serials'
import { useTheme } from '@/hooks/use-theme'
import { fill, useCopy } from '@/lib/copy'
import { count } from '@/lib/format'
import { dropPick, keptPicks, type PackPick, picksOf } from '@/lib/pack-serials'
import type { PackingItem } from '@/lib/serial-types'
import { ICON_STROKE } from '@/lib/theme'
import PressScale from './press-scale'
import SerialProductLine from './serial-product-line'
import StaggerItem from './stagger-item'

type PackItemsProps = {
  items: PackingItem[]
  picks: PackPick[]
  /** The order and parcel the picks belong to (packId). */
  id: string
}

/** The items of a parcel that take a serial, with the units picked so far; each can be undone. */
export default function PackItems({ items, picks, id }: PackItemsProps) {
  // Hooks
  const { pack: copy, remove } = useCopy(serialsCopy, serialsHi)
  const { colors } = useTheme()

  return (
    <View className="gap-3.5">
      {items.map((item, i) => {
        const mine = picksOf(item, picks)
        return (
          <StaggerItem key={`${item.lineId}-${item.variantId}`} index={i}>
            <View className="gap-2">
              <SerialProductLine
                title={item.name}
                sub={item.partOf ? fill(copy.partOf, { name: item.partOf }) : item.sku}
                imageUrl={item.imageUrl}
                chip={{
                  tone: mine.length >= item.toScan ? 'ok' : 'warn',
                  label: fill(copy.count, { n: count(mine.length), total: count(item.toScan) }),
                }}
              />
              {mine.map((p) => (
                <View
                  key={p.serial}
                  className="min-h-11 flex-row items-center gap-2 rounded-tile bg-chip pl-3.5"
                >
                  <Text numberOfLines={1} className="min-w-0 flex-1 font-body text-body text-ink">
                    {p.serial}
                  </Text>
                  <PressScale
                    accessibilityRole="button"
                    accessibilityLabel={fill(remove, { serial: p.serial })}
                    onPress={() => keptPicks.update(id, (all) => dropPick(all, p.serial))}
                    className="size-11 items-center justify-center"
                  >
                    <X size={16} color={colors.muted} strokeWidth={ICON_STROKE} />
                  </PressScale>
                </View>
              ))}
            </View>
          </StaggerItem>
        )
      })}
    </View>
  )
}
