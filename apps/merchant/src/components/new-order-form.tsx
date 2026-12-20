import { useRouter } from 'expo-router'
import { Save, SquareArrowOutUpRight, Trash2 } from 'lucide-react-native'
import { useState } from 'react'
import { Text, View } from 'react-native'
import { commonCopy } from '@/data/common'
import { commonHi } from '@/data/hi/common'
import { newOrderHi } from '@/data/hi/new-order'
import { newOrderCopy } from '@/data/new-order'
import { useDraftOrder } from '@/hooks/use-draft-order'
import { useOnce } from '@/hooks/use-once'
import { refreshDrafts } from '@/hooks/use-save-draft'
import { api } from '@/lib/api'
import { errorMessage } from '@/lib/auth-api'
import { openAdmin } from '@/lib/contact'
import { fill, useCopy } from '@/lib/copy'
import type { DraftDetail } from '@/lib/draft-types'
import { clock } from '@/lib/format'
import { afterSheet } from '@/lib/motion'
import ConfirmSheet from './confirm-sheet'
import DraftBillCard from './draft-bill-card'
import DraftCustomerCard from './draft-customer-card'
import DraftItemsCard from './draft-items-card'
import HeaderMenu from './header-menu'
import PageHeader from './page-header'
import PillButton from './pill-button'
import Screen from './screen'
import StaggerItem from './stagger-item'

type NewOrderFormProps = { draft: DraftDetail | null }

/**
 * New order (Figma V2): items, customer, address, delivery and discount on one page. Take payment
 * saves the draft and goes on; nobody is told and no order is made here.
 */
export default function NewOrderForm({ draft }: NewOrderFormProps) {
  // Hooks
  const copy = useCopy(newOrderCopy, newOrderHi)
  const common = useCopy(commonCopy, commonHi)
  const router = useRouter()
  const order = useDraftOrder(draft)
  const removing = useOnce()
  const [asking, setAsking] = useState(false)
  const [removeError, setRemoveError] = useState<string | null>(null)

  // Event handlers
  const handlePay = () =>
    order.save((id) => router.push({ pathname: '/take-payment/[id]', params: { id } }))
  const handleRemove = () =>
    removing.run(async () => {
      if (!order.id) return
      setRemoveError(null)
      try {
        await api.orders.deleteDraft({ id: order.id })
        await refreshDrafts()
        order.forget()
        setAsking(false)
        afterSheet(() => router.back())
      } catch (err) {
        setRemoveError(errorMessage(err) ?? common.loadFailed)
      }
    })

  // Render logic
  const { id, ref, savedAt, dirty, quote } = order
  const eyebrow = !id
    ? copy.eyebrowNew
    : dirty
      ? fill(copy.eyebrowChanged, { ref: ref ?? '' })
      : savedAt
        ? fill(copy.eyebrowSaved, { ref: ref ?? '', at: clock(savedAt) })
        : fill(copy.eyebrowOpen, { ref: ref ?? '' })
  const menu = [
    ...(dirty && !order.queued
      ? [{ key: 'save', icon: Save, label: copy.menu.save, onPress: () => void order.save() }]
      : []),
    ...(id
      ? [
          {
            key: 'web',
            icon: SquareArrowOutUpRight,
            label: common.openBrowser,
            onPress: () => void openAdmin(`/orders/drafts/${id}`, common.noBrowser),
          },
          {
            key: 'remove',
            icon: Trash2,
            label: copy.menu.remove,
            onPress: () => setAsking(true),
          },
        ]
      : []),
  ]
  const note = order.error ?? (quote.step ? copy.steps[quote.step] : null)

  return (
    <>
      <Screen
        withTabBar={false}
        header={
          <PageHeader
            back
            closes
            eyebrow={eyebrow}
            title={copy.title}
            action={<HeaderMenu title={copy.title} items={menu} />}
          />
        }
        footer={
          <View className="gap-2 pt-2">
            {note ? (
              <Text
                accessibilityRole={order.error ? 'alert' : undefined}
                accessibilityLiveRegion="polite"
                className={`text-center font-body text-note ${order.error ? 'text-bad' : 'text-muted'}`}
              >
                {note}
              </Text>
            ) : null}
            <PillButton
              label={copy.takePayment}
              arrow
              haptic
              busy={order.busy}
              disabled={quote.step !== null || order.queued}
              onPress={handlePay}
            />
          </View>
        }
      >
        {/* What is being saved stays what is on the page. */}
        <View pointerEvents={order.busy ? 'none' : 'auto'} className="gap-4">
          <StaggerItem index={0}>
            <DraftItemsCard
              items={order.form.items}
              onAdd={order.addItem}
              onQuantity={order.setQuantity}
            />
          </StaggerItem>
          <StaggerItem index={1}>
            <DraftCustomerCard order={order} />
          </StaggerItem>
          <StaggerItem index={2}>
            <DraftBillCard order={order} />
          </StaggerItem>
        </View>
      </Screen>
      <ConfirmSheet
        open={asking}
        danger
        title={copy.menu.removeTitle}
        body={copy.menu.removeBody}
        confirmLabel={copy.menu.remove}
        cancelLabel={copy.menu.keep}
        busy={removing.busy}
        error={removeError}
        onConfirm={handleRemove}
        onClose={() => setAsking(false)}
      />
    </>
  )
}
