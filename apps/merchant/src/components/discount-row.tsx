import { Percent, Truck } from 'lucide-react-native'
import { Text, View } from 'react-native'
import { discountsCopy } from '@/data/discounts'
import { discountsHi } from '@/data/hi/discounts'
import { fill, useCopy } from '@/lib/copy'
import { type DiscountItem, discountValue } from '@/lib/discount-words'
import { count, shortDate } from '@/lib/format'
import IconTile from './icon-tile'
import LiveSwitch from './live-switch'
import StatusChip from './status-chip'

type DiscountRowProps = {
  item: DiscountItem
  /** Left out when the member may not change discounts, it has ended, or an app keeps it. */
  onToggle?: () => void
}

/** One discount (Figma V2): its code, what it gives, how often it was used, and its switch. */
export default function DiscountRow({ item: d, onToggle }: DiscountRowProps) {
  // Hooks
  const copy = useCopy(discountsCopy, discountsHi)

  // Render logic
  const name = d.code ?? d.title
  const used = d.usageLimit
    ? fill(copy.usedOf, { n: count(d.usedCount), max: count(d.usageLimit) })
    : fill(copy.used, { n: count(d.usedCount) })
  const when =
    d.lifecycle === 'scheduled' && d.startsAt
      ? fill(copy.starts, { when: shortDate(d.startsAt) })
      : d.lifecycle === 'expired' && d.endsAt
        ? fill(copy.ended, { when: shortDate(d.endsAt) })
        : d.lifecycle === 'active' && d.endsAt
          ? fill(copy.ends, { when: shortDate(d.endsAt) })
          : null
  const sub = [
    discountValue(d, copy.value),
    d.code ? null : copy.automatic,
    d.managedBy ? copy.managed : null,
    when,
  ]

  return (
    <View className="flex-row items-center gap-3 p-3">
      <IconTile icon={d.method === 'free_shipping' ? Truck : Percent} />
      <View className="min-w-0 flex-1 gap-0.5">
        <Text numberOfLines={1} className="font-body-semibold text-row tracking-name text-ink">
          {name}
        </Text>
        <Text numberOfLines={2} className="font-body text-small text-muted">
          {sub.filter(Boolean).join(' · ')}
        </Text>
      </View>
      <Text className="font-body text-small text-muted">{used}</Text>
      {onToggle ? (
        <LiveSwitch
          label={fill(copy.switchLabel, { name })}
          value={d.status === 'active'}
          onChange={onToggle}
        />
      ) : (
        <StatusChip
          tone={d.lifecycle === 'active' ? 'ok' : 'idle'}
          label={copy.tabs[d.lifecycle]}
        />
      )}
    </View>
  )
}
