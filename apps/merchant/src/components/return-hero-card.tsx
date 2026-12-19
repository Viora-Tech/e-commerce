import { returnTimeline } from '@commerce/core/returns'
import { ChevronRight, Truck } from 'lucide-react-native'
import type { ReactNode } from 'react'
import { Text, View } from 'react-native'
import { returnsHi } from '@/data/hi/returns'
import { returnsCopy } from '@/data/returns'
import { useTheme } from '@/hooks/use-theme'
import { fill, useCopy } from '@/lib/copy'
import { money } from '@/lib/format'
import { gatewayName } from '@/lib/return-steps'
import type { ReturnDetail } from '@/lib/return-types'
import { RETURN_TONE } from '@/lib/return-words'
import { ICON_STROKE } from '@/lib/theme'
import OrderThumb from './order-thumb'
import StatusChip from './status-chip'
import TrayCard from './tray-card'

type ReturnHeroCardProps = {
  detail: ReturnDetail
  /** "M" to "L": the swap of an exchange. */
  swap: { from: string; to: string } | null
  /** The action buttons. */
  children?: ReactNode
}

/** The top card of a return (Figma V2): the items, the swap, how far it is and the next step. */
export default function ReturnHeroCard({ detail: r, swap, children }: ReturnHeroCardProps) {
  // Hooks
  const copy = useCopy(returnsCopy, returnsHi)
  const { colors } = useTheme()

  // Render logic
  const { detail: words } = copy
  const [first, ...others] = r.lines
  const value = r.lines.reduce((sum, l) => sum + l.unitPricePaise * l.returnQuantity, 0)
  const variant = first?.variantTitle !== 'Default' ? first?.variantTitle : null
  const courier = r.pickupProvider ?? r.rtoShipment?.provider
  const waybill = r.pickupWaybill ?? r.rtoShipment?.waybill
  const way =
    r.pickupMethod === 'customer'
      ? words.byCustomer
      : courier
        ? fill(r.rtoShipment ? '{courier}' : words.byCourier, { courier: gatewayName(courier) })
        : null
  const strip = way ? (
    <View className="flex-1 flex-row items-center gap-2">
      <Truck size={16} color={colors.muted} strokeWidth={ICON_STROKE} />
      <Text numberOfLines={1} className="min-w-0 flex-1 font-body-medium text-small text-ink">
        {way}
      </Text>
      {waybill ? (
        <Text selectable numberOfLines={1} className="font-body text-small text-muted">
          {fill(words.awb, { n: waybill })}
        </Text>
      ) : null}
    </View>
  ) : undefined
  const about = [
    variant,
    first ? fill(words.qty, { n: first.returnQuantity }) : null,
    others.length > 0 ? fill(words.moreItems, { n: others.length }) : null,
  ]

  return (
    <TrayCard inset="hero" gapClass="gap-4" edge={copy.kind[r.kind]} strip={strip}>
      <View className="flex-row items-center gap-3.5">
        <OrderThumb uri={first?.imageUrl} />
        <View className="min-w-0 flex-1 gap-1">
          <Text numberOfLines={2} className="font-body-medium text-body text-ink">
            {first?.title ?? r.label}
          </Text>
          {swap ? (
            <View className="flex-row flex-wrap items-center gap-1.5">
              <Text className="font-body-semibold text-stat text-muted">{swap.from}</Text>
              <ChevronRight size={16} color={colors.ink} strokeWidth={ICON_STROKE} />
              <Text className="font-body-semibold text-stat text-ink">{swap.to}</Text>
            </View>
          ) : (
            <Text numberOfLines={1} className="font-body text-small text-muted">
              {about.filter(Boolean).join(' · ')}
            </Text>
          )}
        </View>
        <View className="items-end gap-1.5">
          <Text className="font-body-semibold text-row text-ink">{money(value)}</Text>
          <StatusChip tone={RETURN_TONE[r.status]} label={copy.status[r.status]} />
        </View>
      </View>
      <View className="flex-row gap-1.5">
        {returnTimeline(r).map((s) => (
          <View key={s.key} className="flex-1 gap-1.5">
            <View className={`h-[0.3125rem] rounded-full ${s.done ? 'bg-graph' : 'bg-chip'}`} />
            <Text
              numberOfLines={1}
              adjustsFontSizeToFit
              className={`font-body-medium text-mini ${s.done ? 'text-ink' : 'text-muted'}`}
            >
              {words.step[s.key]}
            </Text>
          </View>
        ))}
      </View>
      {children}
    </TrayCard>
  )
}
