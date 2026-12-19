import { ChevronRight } from 'lucide-react-native'
import { Text, View } from 'react-native'
import { serialsHi } from '@/data/hi/serials'
import { serialsCopy } from '@/data/serials'
import { useKept } from '@/hooks/use-kept'
import { useTheme } from '@/hooks/use-theme'
import { fill, useCopy } from '@/lib/copy'
import { count } from '@/lib/format'
import { CARD_PRESS_SCALE } from '@/lib/motion'
import { keptScans, lineScans, outstanding } from '@/lib/serial-scan'
import type { PurchaseLine } from '@/lib/serial-types'
import { ICON_STROKE } from '@/lib/theme'
import PressScale from './press-scale'
import SerialProductLine from './serial-product-line'

type PurchaseLineRowProps = {
  line: PurchaseLine
  /** Nothing can be received on this order any more. */
  closed: boolean
  onScan: () => void
}

/** One product of a purchase order: how many are in, and "Scan the boxes" when it has serials. */
export default function PurchaseLineRow({ line, closed, onScan }: PurchaseLineRowProps) {
  // Hooks
  const { order: copy } = useCopy(serialsCopy, serialsHi)
  const { colors } = useTheme()
  const waiting = useKept(keptScans, lineScans(line.id)).length

  // Render logic
  const left = outstanding(line)
  const open = !closed && left > 0
  const chip =
    left === 0
      ? { tone: 'ok' as const, label: copy.all }
      : {
          tone: 'warn' as const,
          label: fill(copy.in, { n: count(line.received), total: count(line.quantity) }),
        }
  const product = (
    <SerialProductLine
      title={line.productTitle}
      variant={line.variantTitle}
      sub={line.sku}
      imageUrl={line.imageUrl}
      chip={chip}
    />
  )

  // Early returns
  if (!open || !line.trackSerials) {
    return (
      <View className="gap-2 p-2.5">
        {product}
        {open ? <Text className="font-body text-small text-muted">{copy.plain}</Text> : null}
      </View>
    )
  }

  return (
    <PressScale
      scale={CARD_PRESS_SCALE}
      accessibilityRole="button"
      onPress={onScan}
      className="gap-2 rounded-field p-2.5 active:bg-chip"
    >
      {product}
      <View className="min-h-8 flex-row items-center gap-2">
        <Text
          className={`min-w-0 flex-1 font-body-medium text-note ${waiting > 0 ? 'text-warn-ink' : 'text-ink'}`}
        >
          {waiting > 0 ? fill(copy.waiting, { n: count(waiting) }) : copy.scan}
        </Text>
        <ChevronRight size={18} color={colors.faint} strokeWidth={ICON_STROKE} />
      </View>
    </PressScale>
  )
}
