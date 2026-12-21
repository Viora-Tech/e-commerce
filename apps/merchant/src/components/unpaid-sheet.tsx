import { Text, View } from 'react-native'
import { commonCopy } from '@/data/common'
import { commonHi } from '@/data/hi/common'
import { unfinishedHi } from '@/data/hi/unfinished'
import { unfinishedCopy } from '@/data/unfinished'
import { useStores } from '@/hooks/use-stores'
import { useUnpaidCheckout } from '@/hooks/use-unfinished'
import { errorMessage } from '@/lib/auth-api'
import { openAdmin, openCall, openWhatsapp } from '@/lib/contact'
import { fill, useCopy } from '@/lib/copy'
import { money } from '@/lib/format'
import { type Draft, unpaidMessage } from '@/lib/unfinished'
import BottomSheet from './bottom-sheet'
import MoneyLine from './money-line'
import PillButton from './pill-button'
import SkeletonBlock from './skeleton-block'
import TrayCard from './tray-card'

type UnpaidSheetProps = {
  /** Kept while the sheet goes away, so its words do not vanish first. */
  item: Draft | null
  open: boolean
  onClose: () => void
}

/**
 * A shopper's unpaid checkout: what they wanted to buy, and the pay link to send them on WhatsApp.
 * Marking it paid stays on the web, where the payment can be looked up.
 */
export default function UnpaidSheet({ item, open, onClose }: UnpaidSheetProps) {
  // Hooks
  const copy = useCopy(unfinishedCopy, unfinishedHi)
  const common = useCopy(commonCopy, commonHi)
  const stores = useStores()
  const draft = useUnpaidCheckout(open ? (item?.id ?? null) : null)

  // Event handlers
  const handleWhatsapp = () => {
    if (!phone || !link) return
    const text = unpaidMessage(name, { amount, store, link }, unfinishedCopy.message.texts)
    openWhatsapp(phone, common.noBrowser, text)
  }

  // Early returns
  if (!item) return null

  // Render logic
  const { unpaid: words } = copy
  const d = draft.data
  const name = d?.customer?.name ?? d?.shippingAddress?.name ?? item.customerName
  const phone = d ? (d.phone ?? d.shippingAddress?.phone ?? d.customer?.phone ?? null) : null
  const link = d?.payLink ?? null
  const amount = money(item.totalPaise)
  const active = stores.data?.activeOrganizationId
  const store = stores.data?.stores.find((s) => s.organizationId === active)?.name ?? null
  const tries = item.failedAttempts
  // Asking for money that came in, or that they say they sent, would make them pay twice.
  const asks = !item.refundNeeded && !item.shopperPaid && !item.expiredAt
  const notes = [
    item.refundNeeded
      ? words.refund
      : item.shopperPaid
        ? words.saysPaid
        : item.expiredAt
          ? words.expired
          : words.body,
    tries > 0 ? (tries === 1 ? words.failedOnce : fill(words.failedTimes, { n: tries })) : null,
    d && !phone ? words.noPhone : null,
    d && !link && asks ? words.noLink : null,
  ]

  return (
    <BottomSheet open={open} onClose={onClose}>
      <View className="gap-1.5 px-1">
        <Text
          accessibilityRole="header"
          className="font-body-semibold text-page tracking-name text-ink"
        >
          {fill(words.title, { name: name ?? item.email ?? copy.noName, amount })}
        </Text>
        {notes.filter(Boolean).map((line) => (
          <Text key={line} className="font-body text-body text-muted">
            {line}
          </Text>
        ))}
      </View>
      {draft.isError || d === null ? (
        <Text accessibilityRole="alert" className="px-1 font-body-medium text-body text-bad">
          {errorMessage(draft.error) ?? words.loadFailed}
        </Text>
      ) : d ? (
        <TrayCard gapClass="gap-2.5">
          {d.lines.map((l) => (
            <MoneyLine
              key={l.id}
              label={[l.title, l.variantTitle, l.quantity > 1 ? `x ${l.quantity}` : null]
                .filter(Boolean)
                .join(' · ')}
              value={money(l.unitPricePaise * l.quantity)}
            />
          ))}
        </TrayCard>
      ) : (
        <SkeletonBlock className="h-20 w-full rounded-tray" />
      )}
      <View className="gap-2">
        {asks && phone && link ? (
          <PillButton label={words.whatsapp} haptic onPress={handleWhatsapp} />
        ) : null}
        {phone ? (
          <PillButton
            label={words.call}
            tone="light"
            onPress={() => openCall(phone, common.noBrowser)}
          />
        ) : null}
        <PillButton
          label={common.openBrowser}
          tone="light"
          onPress={() => openAdmin(`/orders/drafts/${item.id}`, common.noBrowser)}
        />
        <PillButton label={common.close} tone="light" onPress={onClose} />
      </View>
    </BottomSheet>
  )
}
