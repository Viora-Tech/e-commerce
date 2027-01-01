'use client'

import { ArrowLeftRight, TriangleAlert } from '@commerce/ui/icons'
import { Alert, AlertDescription, AlertTitle } from '@commerce/ui/shadcn/alert'
import { useState } from 'react'
import PageHeader from '@/components/layout/page-header'
import StatusChip from '@/components/layout/status-chip'
import OrderPageFrame from '@/components/orders/order-page-frame'
import StatusLabel from '@/components/status/status-label'
import { aftercareListContent, exchangeDetailContent } from '@/data/aftercare'
import { returnDetailContent } from '@/data/returns'
import { useCopy, useFormat } from '@/hooks/use-copy'
import { useRouter } from '@/lib/navigation'
import { routes } from '@/lib/routes'
import AftercareGstCard from './aftercare-gst-card'
import AftercarePeopleCards from './aftercare-people-cards'
import AftercareProgressCard from './aftercare-progress-card'
import { type AftercareDetail, type ExchangeSide, variantName } from './aftercare-types'
import ClaimSerialNotice from './claim-serial-notice'
import ExchangeNextStep from './exchange-next-step'
import ExchangeOfferCard from './exchange-offer-card'
import ExchangeParcelsCard from './exchange-parcels-card'
import ExchangeSwapCard from './exchange-swap-card'
import ReturnOutcomeCard from './return-outcome-card'
import ReturnReasonCard from './return-reason-card'
import ReturnResolveCard from './return-resolve-card'
import type { ReturnDetail } from './return-types'

type ExchangeViewProps = { detail: ReturnDetail; more: AftercareDetail; exchange: ExchangeSide }

/** Orders → Returns → one exchange: the swap, its two parcels and the one next step. */
export default function ExchangeView({ detail: r, more, exchange }: ExchangeViewProps) {
  // Hooks
  const copy = useCopy(exchangeDetailContent)
  const { waitingFor } = useCopy(aftercareListContent)
  const base = useCopy(returnDetailContent)
  const fmt = useFormat()
  const router = useRouter()
  const [changing, setChanging] = useState(false)

  // Event handlers
  const handleChanged = () => {
    setChanging(false)
    router.refresh()
  }

  // Render logic
  const line = exchange.lines[0]
  const item = variantName(line?.wanted, line?.title ?? '')
  const swaps = r.preferredResolution === 'exchange'
  const deciding = r.status === 'requested'
  const offering = deciding && (changing || (exchange.soldOut && !r.offer))
  // Arrived, but the new item cannot go out: the customer wants money, or it is gone.
  const settle = r.status === 'received' && !more.newOrder && (!swaps || exchange.soldOut)
  const shared = { detail: r, more, onChanged: handleChanged }

  return (
    <OrderPageFrame
      header={
        <PageHeader
          title={`${copy.heading.exchange} ${r.label}`}
          back={{ label: base.back, href: routes.orders.returns() }}
          badges={
            more.feeDue && !deciding && r.status !== 'rejected' ? (
              <StatusChip tone="attention">{waitingFor.payment}</StatusChip>
            ) : deciding && r.offer && !r.offer.answer ? (
              <StatusChip tone="attention">{copy.offer.eyebrow}</StatusChip>
            ) : r.status === 'resolved' && more.newOrder && !more.newOrder.sentAt ? (
              <StatusChip tone="info">{copy.parcels.chips.made}</StatusChip>
            ) : (
              <StatusLabel kind="return" value={r.status} variant="soft" />
            )
          }
          subtitle={[base.askedOn(fmt.when(r.requestedAt)), base.forOrder(r.order.number)].join(
            ' · ',
          )}
          lead={{ kind: 'icon', node: <ArrowLeftRight aria-hidden="true" /> }}
        />
      }
      nextStep={
        <ExchangeNextStep
          {...shared}
          exchange={exchange}
          item={item}
          changing={changing}
          onChange={() => setChanging(true)}
        />
      }
      main={
        <>
          {deciding && exchange.soldOut ? (
            <Alert tone="warning">
              <TriangleAlert aria-hidden="true" />
              <AlertTitle>{copy.soldOut.title(item)}</AlertTitle>
              <AlertDescription>
                {copy.soldOut.body(item, fmt.when(r.requestedAt))}
              </AlertDescription>
            </Alert>
          ) : null}
          <ClaimSerialNotice
            returnId={r.id}
            serial={r.serialNumber}
            stage={`${r.status} ${r.restockedAt ?? ''}`}
          />
          <ExchangeSwapCard {...shared} exchange={exchange} />
          {offering ? (
            <ExchangeOfferCard detail={r} exchange={exchange} onChanged={handleChanged} />
          ) : null}
          {settle ? (
            <ReturnResolveCard
              detail={r}
              outcomes={['refund', 'credit', 'close']}
              onChanged={handleChanged}
            />
          ) : null}
          {r.status === 'resolved' && r.resolution !== 'exchange' ? (
            <ReturnOutcomeCard detail={r} onChanged={handleChanged} />
          ) : null}
          {deciding ||
          r.status === 'cancelled' ||
          (r.status === 'rejected' && !r.approvedAt) ? null : (
            <ExchangeParcelsCard detail={r} more={more} />
          )}
          <ReturnReasonCard
            detail={r}
            {...(swaps && line?.wanted
              ? { askedFor: copy.said.askedFor(item, variantName(line.from, line.title ?? '')) }
              : {})}
          />
        </>
      }
      side={
        <>
          <AftercareProgressCard detail={r} more={more} />
          <AftercareGstCard more={more} />
          <AftercarePeopleCards detail={r} more={more} />
        </>
      }
    />
  )
}
