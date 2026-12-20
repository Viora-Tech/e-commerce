import { ChevronRight, Truck } from 'lucide-react-native'
import { useState } from 'react'
import { Text, View } from 'react-native'
import { newOrderHi } from '@/data/hi/new-order'
import { newOrderCopy } from '@/data/new-order'
import type { DraftOrder } from '@/hooks/use-draft-order'
import { useTheme } from '@/hooks/use-theme'
import { fill, useCopy } from '@/lib/copy'
import { charge, deliveryWords } from '@/lib/draft-words'
import { money } from '@/lib/format'
import { CARD_PRESS_SCALE } from '@/lib/motion'
import { ICON_STROKE } from '@/lib/theme'
import Divider from './divider'
import DraftDeliverySheet from './draft-delivery-sheet'
import DraftDiscountSheet from './draft-discount-sheet'
import MoneyLine from './money-line'
import PressScale from './press-scale'
import TrayCard from './tray-card'

type DraftBillCardProps = { order: DraftOrder }

/** Delivery, discount and the total (Figma V2 New order). */
export default function DraftBillCard({ order }: DraftBillCardProps) {
  // Hooks
  const copy = useCopy(newOrderCopy, newOrderHi)
  const { colors } = useTheme()
  const [sheet, setSheet] = useState<{ n: number; open: 'delivery' | 'discount' | null }>({
    n: 0,
    open: null,
  })

  // Event handlers
  const show = (open: 'delivery' | 'discount') => () => setSheet((s) => ({ n: s.n + 1, open }))
  const handleClose = () => setSheet((s) => ({ ...s, open: null }))
  const handleDiscount = () => {
    if (order.quote.codeFailed) order.quote.retryCode()
    else show('discount')()
  }

  // Render logic
  const { form, quote } = order
  const { delivery, bill, check } = quote
  const words = deliveryWords(delivery, copy.delivery)
  const fixed = delivery.state === 'waiting' || delivery.state === 'notNeeded'
  const problem = delivery.state === 'ask' || delivery.state === 'failed'
  const code = form.discount.kind === 'code' ? form.discount.code : null
  const refused = check && !check.ok ? copy.discount.refused[check.reason] : null
  const note = quote.codeFailed ? fill(copy.discount.checkFailed, { code: code ?? '' }) : refused
  const label = code
    ? fill(copy.discount.codeRow, { code })
    : form.discount.kind === 'none'
      ? copy.discount.add
      : copy.discount.row
  const off =
    form.discount.kind === 'none'
      ? null
      : code && !check && !quote.codeFailed
        ? copy.discount.checking
        : check?.ok && check.amountPaise === 0 && check.freeShipping
          ? check.label
          : bill.discountPaise > 0
            ? `−${money(bill.discountPaise)}`
            : null

  return (
    <>
      <TrayCard inset="list">
        <PressScale
          scale={CARD_PRESS_SCALE}
          accessibilityRole="button"
          accessibilityState={{ disabled: fixed }}
          disabled={fixed}
          onPress={show('delivery')}
          className="flex-row items-center gap-3 rounded-tile p-3 active:bg-chip"
        >
          <Truck size={19} color={problem ? colors.bad : colors.ink} strokeWidth={ICON_STROKE} />
          <View className="min-w-0 flex-1 gap-0.5">
            <Text className={`font-body-medium text-row ${problem ? 'text-bad' : 'text-ink'}`}>
              {words.title}
            </Text>
            {words.body ? (
              <Text className="font-body text-note text-muted">{words.body}</Text>
            ) : null}
          </View>
          {delivery.state === 'ready' ? (
            <Text className="font-body-medium text-row text-ink">
              {charge(bill.deliveryPaise, copy.delivery)}
            </Text>
          ) : null}
          {fixed ? null : <ChevronRight size={18} color={colors.faint} strokeWidth={ICON_STROKE} />}
        </PressScale>
        <View className="px-3">
          <Divider />
        </View>
        <View className="gap-1 p-3">
          <MoneyLine label={copy.bill.items} value={money(bill.itemsPaise)} />
          {bill.itemsPaise > 0 || form.discount.kind !== 'none' ? (
            <PressScale
              accessibilityRole="button"
              onPress={handleDiscount}
              className="min-h-11 justify-center active:opacity-70"
            >
              <View className="flex-row items-center gap-3">
                <Text numberOfLines={1} className="min-w-0 flex-1 font-body text-body text-muted">
                  {label}
                </Text>
                {off ? <Text className="font-body text-body text-ink">{off}</Text> : null}
                <ChevronRight size={16} color={colors.faint} strokeWidth={ICON_STROKE} />
              </View>
              {note ? <Text className="font-body text-note text-bad">{note}</Text> : null}
            </PressScale>
          ) : null}
          {delivery.state === 'ready' && bill.deliveryPaise > 0 ? (
            <MoneyLine label={copy.bill.delivery} value={money(bill.deliveryPaise)} />
          ) : null}
          <View className="pt-1.5">
            <MoneyLine
              strong
              label={copy.bill.total}
              value={quote.open ? '…' : money(bill.totalPaise)}
            />
          </View>
          <Text className="font-body text-note text-muted">{copy.bill.gst}</Text>
        </View>
      </TrayCard>
      <DraftDeliverySheet
        key={`delivery-${sheet.n}`}
        open={sheet.open === 'delivery'}
        quote={quote}
        chosen={form.delivery}
        onChoose={order.setDelivery}
        onClose={handleClose}
      />
      <DraftDiscountSheet
        key={`discount-${sheet.n}`}
        open={sheet.open === 'discount'}
        form={form}
        itemsPaise={bill.itemsPaise}
        deliveryPaise={delivery.paise}
        onSave={order.setDiscount}
        onClose={handleClose}
      />
    </>
  )
}
