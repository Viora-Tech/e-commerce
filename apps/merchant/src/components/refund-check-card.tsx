import { Text, View } from 'react-native'
import { refundHi } from '@/data/hi/refund'
import { refundCopy } from '@/data/refund'
import { fill, useCopy } from '@/lib/copy'
import { money } from '@/lib/format'
import type { RefundMark } from '@/lib/refund-plan'
import PillButton from './pill-button'
import TrayCard from './tray-card'

type RefundCheckCardProps = {
  mark: RefundMark | 'unreadable'
  /** Read long enough after, and the refund is not on the order. */
  absent: boolean
  checking: boolean
  onCheck: () => void
  /** The member looked for themselves: the page opens for another try. */
  onClear: () => void
}

/** A refund whose answer was lost: nothing else can be sent until it is clear what happened. */
export default function RefundCheckCard({
  mark,
  absent,
  checking,
  onCheck,
  onClear,
}: RefundCheckCardProps) {
  // Hooks
  const { check: copy } = useCopy(refundCopy, refundHi)

  // Render logic
  const known = mark === 'unreadable' ? null : mark
  const words = { amount: known ? money(known.amountPaise) : '' }
  // Only a refund through a gateway can have left without our server knowing.
  const outside = !known || known.way === 'original'
  const body = absent
    ? [known ? fill(copy.absent, words) : copy.absentAny, outside ? copy.gateway : copy.here]
    : [fill(copy.waiting, words)]

  return (
    <TrayCard inset="hero" gapClass="gap-4">
      <View accessibilityRole="alert" className="gap-2">
        <Text className="font-body-semibold text-page tracking-name text-ink">{copy.title}</Text>
        {body.map((line) => (
          <Text key={line} className="font-body text-body text-muted">
            {line}
          </Text>
        ))}
      </View>
      <View className="gap-2">
        <PillButton label={copy.again} busy={checking} onPress={onCheck} />
        {absent ? (
          <PillButton label={copy.clear} tone="light" disabled={checking} onPress={onClear} />
        ) : null}
      </View>
    </TrayCard>
  )
}
