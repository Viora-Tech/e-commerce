import { Text, View } from 'react-native'
import { ordersHi } from '@/data/hi/orders'
import { refundHi } from '@/data/hi/refund'
import { ordersCopy } from '@/data/orders'
import { refundCopy } from '@/data/refund'
import { fill, useCopy } from '@/lib/copy'
import { money, shortDate } from '@/lib/format'
import type { RefundPayment } from '@/lib/refund-plan'
import AnimatedNumber from './animated-number'
import PressScale from './press-scale'
import PriceInput from './price-input'
import TrayCard from './tray-card'

type RefundAmountCardProps = {
  payment: RefundPayment
  /** What the ticked items come to, capped at what is left. */
  suggestedPaise: number
  /** They come to more than this payment still holds. */
  capped: boolean
  /** Typed by hand; null while the ticks decide. */
  typed: string | null
  invalid: boolean
  onType: (text: string) => void
  onEdit: () => void
  onAll: () => void
}

/** The top of Refund (Figma V2 "Give back"): the amount, what it is part of, and changing it. */
export default function RefundAmountCard({
  payment: p,
  suggestedPaise,
  capped,
  typed,
  invalid,
  onType,
  onEdit,
  onAll,
}: RefundAmountCardProps) {
  // Hooks
  const copy = useCopy(refundCopy, refundHi)
  const { detail } = useCopy(ordersCopy, ordersHi)

  // Render logic
  const gone = p.paidPaise - p.leftPaise
  const of = fill(p.method ? copy.of : copy.ofPlain, {
    paid: money(p.paidPaise),
    method: p.method ? detail.methods[p.method] : '',
    day: shortDate(p.at),
  })
  const left = money(p.leftPaise)
  const help =
    typed !== null
      ? fill(invalid ? copy.tooMuch : copy.most, { amount: left })
      : capped
        ? fill(copy.capped, { amount: left })
        : suggestedPaise === 0
          ? copy.start
          : null

  return (
    <TrayCard inset="hero" gapClass="gap-2" edge={copy.giveBack}>
      <View className="flex-row items-center gap-3 pt-1">
        <View className="min-w-0 flex-1">
          {typed === null ? (
            <AnimatedNumber
              value={suggestedPaise}
              format={money}
              numberOfLines={1}
              adjustsFontSizeToFit
              className="font-body-semibold text-amount tracking-hero text-ink"
            />
          ) : (
            <PriceInput
              label={copy.amount}
              text={typed}
              placeholder="0"
              invalid={invalid}
              onChange={onType}
              size="hero"
            />
          )}
        </View>
        <PressScale
          accessibilityRole="button"
          onPress={typed === null ? onEdit : onAll}
          className="min-h-11 items-center justify-center rounded-full bg-chip px-4 active:opacity-70"
        >
          <Text className="font-body-semibold text-note text-ink">
            {typed === null ? copy.edit : copy.all}
          </Text>
        </PressScale>
      </View>
      <Text className="font-body text-small text-muted">
        {[of, gone > 0 ? fill(copy.already, { amount: money(gone) }) : null]
          .filter(Boolean)
          .join('. ')}
      </Text>
      {help ? (
        <Text
          accessibilityLiveRegion="polite"
          className={`font-body-medium text-small ${invalid ? 'text-bad' : 'text-ink'}`}
        >
          {help}
        </Text>
      ) : null}
    </TrayCard>
  )
}
