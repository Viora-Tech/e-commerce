import { useLocalSearchParams, useRouter } from 'expo-router'
import { Check, Clock3, Lock, SearchX, Wallet } from 'lucide-react-native'
import { useState } from 'react'
import EmptyCard from '@/components/empty-card'
import ErrorCard from '@/components/error-card'
import PageHeader from '@/components/page-header'
import RefundCheckCard from '@/components/refund-check-card'
import RefundForm from '@/components/refund-form'
import Screen from '@/components/screen'
import SkeletonRows from '@/components/skeleton-rows'
import { ordersHi } from '@/data/hi/orders'
import { refundHi } from '@/data/hi/refund'
import { ordersCopy } from '@/data/orders'
import { refundCopy } from '@/data/refund'
import { useCan, useMember } from '@/hooks/use-member'
import { useRefund, useRefundOptions } from '@/hooks/use-refund'
import { errorMessage } from '@/lib/auth-api'
import { fill, useCopy } from '@/lib/copy'
import { money } from '@/lib/format'
import { refundablePayments } from '@/lib/refund-plan'
import { gatewayName } from '@/lib/return-steps'

/**
 * Refund an order (Figma V2). Real money: the form shows only while nothing is in doubt, and one
 * confirm sends one refund.
 */
export default function RefundScreen() {
  // Hooks
  const { id } = useLocalSearchParams<{ id: string }>()
  const copy = useCopy(refundCopy, refundHi)
  const { detail } = useCopy(ordersCopy, ordersHi)
  const router = useRouter()
  const can = useCan()
  const member = useMember()
  const refund = useRefund(id)
  const options = useRefundOptions(id, can('orders.refund'))
  const [checking, setChecking] = useState(false)

  // Event handlers
  const handleCheck = async () => {
    setChecking(true)
    await refund.order.refetch()
    setChecking(false)
  }
  const handleClear = () => refund.forget().catch(() => undefined)

  // Render logic
  const o = refund.order.data
  const name = o?.customer?.name ?? o?.shippingAddress?.name ?? o?.email ?? copy.theCustomer
  const header = (
    <PageHeader
      back
      closes
      eyebrow={o ? fill(copy.eyebrow, { n: o.number, name }) : undefined}
      title={copy.title}
    />
  )
  const toOrder = {
    label: copy.toOrder,
    // Opened from the order, so it is underneath; from anywhere else it takes this page's place.
    onPress: () =>
      router.canGoBack()
        ? router.back()
        : router.replace({ pathname: '/order/[id]', params: { id } }),
  }
  const { finished, mark, outcome } = refund
  const payments = o ? refundablePayments(o) : []
  const failed = member.error ?? refund.order.error ?? options.error
  const loading = member.isPending || refund.order.isPending || !refund.ready || options.isPending

  // Early returns
  if (o && !finished && !outcome && options.data && refund.ready && payments.length > 0) {
    return (
      <RefundForm
        header={header}
        order={o}
        name={name}
        payments={payments}
        original={options.data.original}
        busy={refund.busy}
        error={refund.error}
        onSend={refund.send}
      />
    )
  }

  return (
    <Screen
      withTabBar={false}
      header={header}
      refreshing={refund.order.isRefetching}
      onRefresh={handleCheck}
    >
      {finished ? (
        <EmptyCard
          icon={finished.kind === 'done' ? Check : Clock3}
          title={
            finished.kind === 'done'
              ? fill(copy.done, { amount: money(finished.amountPaise) })
              : copy.queued
          }
          body={
            finished.kind === 'done'
              ? fill(copy.doneWays[finished.way], { gateway: gatewayName(finished.gateway), name })
              : copy.queuedBody
          }
          action={toOrder}
        />
      ) : mark && outcome ? (
        <RefundCheckCard
          mark={mark}
          absent={outcome === 'absent'}
          checking={checking}
          onCheck={handleCheck}
          onClear={handleClear}
        />
      ) : member.isSuccess && !can('orders.refund') ? (
        <EmptyCard icon={Lock} title={copy.noAccess} action={toOrder} />
      ) : failed ? (
        <ErrorCard
          message={errorMessage(failed)}
          onRetry={() => {
            member.refetch()
            refund.order.refetch()
            options.refetch()
          }}
        />
      ) : loading ? (
        <SkeletonRows rows={4} />
      ) : !o ? (
        <EmptyCard icon={SearchX} title={detail.notFound} />
      ) : (
        <EmptyCard icon={Wallet} title={copy.nothing} body={copy.nothingBody} action={toOrder} />
      )}
    </Screen>
  )
}
