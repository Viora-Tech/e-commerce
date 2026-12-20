import { orderRef } from '@commerce/core/draft-number'
import { useLocalSearchParams, usePreventRemove, useRouter } from 'expo-router'
import { Lock } from 'lucide-react-native'
import { useEffect } from 'react'
import DraftGoneCard from '@/components/draft-gone-card'
import EmptyCard from '@/components/empty-card'
import ErrorCard from '@/components/error-card'
import PageHeader from '@/components/page-header'
import PaymentDone from '@/components/payment-done'
import PillButton from '@/components/pill-button'
import Screen from '@/components/screen'
import SkeletonRows from '@/components/skeleton-rows'
import TakePaymentForm from '@/components/take-payment-form'
import { newOrderHi } from '@/data/hi/new-order'
import { takePaymentHi } from '@/data/hi/take-payment'
import { newOrderCopy } from '@/data/new-order'
import { takePaymentCopy } from '@/data/take-payment'
import { useCan, useMember } from '@/hooks/use-member'
import { useTakePayment } from '@/hooks/use-take-payment'
import { errorMessage } from '@/lib/auth-api'
import { fill, useCopy } from '@/lib/copy'
import { dueOf } from '@/lib/draft-payment'
import { money } from '@/lib/format'

/** The order on top of the tabs: the pages that made it are gone, so back never makes it again. */
const openOrder = (router: ReturnType<typeof useRouter>, id: string) => {
  if (router.canDismiss()) router.dismissAll()
  router.push({ pathname: '/order/[id]', params: { id } })
}

/** Take payment (Figma V2) for a saved draft: email a link, or make the order now. */
export default function TakePaymentScreen() {
  // Hooks
  const copy = useCopy(takePaymentCopy, takePaymentHi)
  const { noAccess } = useCopy(newOrderCopy, newOrderHi)
  const { id } = useLocalSearchParams<{ id: string }>()
  const router = useRouter()
  const member = useMember()
  const can = useCan()
  const pay = useTakePayment(id)

  // The answer has to land on this page: leaving while it is on its way is held back.
  usePreventRemove(pay.busy, () => undefined)

  useEffect(() => {
    if (pay.made?.paid && !pay.busy) openOrder(router, pay.made.id)
  }, [pay.made, pay.busy, router])

  // Render logic
  const { made, linkDone, draft } = pay
  const settled = made?.paid ? made.id : null
  const d = draft.data
  const mayMake = can('drafts.write')
  const eyebrow = d ? fill(copy.eyebrow, { ref: orderRef(d) }) : ''
  if (d && mayMake && !made && !linkDone) {
    return <TakePaymentForm draft={d} pay={pay} eyebrow={eyebrow} />
  }

  return (
    <Screen header={<PageHeader back eyebrow={eyebrow} title={copy.title} />} withTabBar={false}>
      {settled ? (
        // Shown for a moment only: the order opens by itself.
        <PillButton label={copy.buttons.seeOrder} onPress={() => openOrder(router, settled)} />
      ) : made || linkDone ? (
        <PaymentDone
          pay={pay}
          made={made}
          email={d?.email ?? ''}
          amount={d ? money(dueOf(d)) : ''}
          onOrder={() => made && openOrder(router, made.id)}
        />
      ) : draft.isError ? (
        <ErrorCard message={errorMessage(draft.error)} onRetry={() => draft.refetch()} />
      ) : draft.isPending || member.isPending ? (
        <SkeletonRows rows={3} />
      ) : !mayMake ? (
        <EmptyCard icon={Lock} title={noAccess} />
      ) : (
        <DraftGoneCard id={id} />
      )}
    </Screen>
  )
}
