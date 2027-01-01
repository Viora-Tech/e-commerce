'use client'

import { ShieldCheck } from '@commerce/ui/icons'
import PageHeader from '@/components/layout/page-header'
import StatusChip from '@/components/layout/status-chip'
import OrderPageFrame from '@/components/orders/order-page-frame'
import StatusLabel from '@/components/status/status-label'
import { aftercareListContent, exchangeDetailContent } from '@/data/aftercare'
import { returnDetailContent } from '@/data/returns'
import { warrantyDetailContent } from '@/data/warranty-claims'
import { useCopy, useFormat } from '@/hooks/use-copy'
import { useRouter } from '@/lib/navigation'
import { routes } from '@/lib/routes'
import AftercareGstCard from './aftercare-gst-card'
import AftercarePeopleCards from './aftercare-people-cards'
import AftercareProgressCard from './aftercare-progress-card'
import type { AftercareDetail, WarrantySide } from './aftercare-types'
import BrandClaimCard from './brand-claim-card'
import ClaimMessagesCard from './claim-messages-card'
import ClaimRiskChip from './claim-risk-chip'
import ClaimSerialNotice from './claim-serial-notice'
import ExchangeParcelsCard from './exchange-parcels-card'
import type { ReturnDetail } from './return-types'
import WarrantyCoverCard from './warranty-cover-card'
import WarrantyDecideCard from './warranty-decide-card'
import WarrantyNextStep from './warranty-next-step'
import WarrantyOutcomeCard from './warranty-outcome-card'
import WarrantyProblemCard from './warranty-problem-card'
import WarrantyTestCard from './warranty-test-card'

type WarrantyViewProps = { detail: ReturnDetail; more: AftercareDetail; warranty: WarrantySide }

/** Orders → Returns → one warranty claim: test the item, then choose what the customer gets. */
export default function WarrantyView({ detail: r, more, warranty }: WarrantyViewProps) {
  // Hooks
  const copy = useCopy(exchangeDetailContent)
  const { test } = useCopy(warrantyDetailContent)
  const { parcels } = useCopy(exchangeDetailContent)
  const { waitingFor } = useCopy(aftercareListContent)
  const base = useCopy(returnDetailContent)
  const fmt = useFormat()
  const router = useRouter()

  // Helpers
  const refresh = () => router.refresh()

  // Render logic
  // Its order for the new item may have been cancelled: then the claim is open again.
  const reopened = r.status === 'resolved' && r.resolution === 'exchange' && !more.newOrder
  const testing = (r.status === 'received' && !r.resolution) || reopened
  const shared = { detail: r, more, onChanged: refresh }

  return (
    <OrderPageFrame
      header={
        <PageHeader
          title={`${copy.heading.warranty} ${r.label}`}
          back={{ label: base.back, href: routes.orders.returns() }}
          badges={
            <>
              {more.feeDue && r.status === 'received' ? (
                <StatusChip tone="attention">{waitingFor.payment}</StatusChip>
              ) : testing && r.testResult ? (
                <StatusChip tone="attention">{test.options[r.testResult].label}</StatusChip>
              ) : r.status === 'resolved' && more.newOrder && !more.newOrder.sentAt ? (
                <StatusChip tone="info">{parcels.chips.made}</StatusChip>
              ) : (
                <StatusLabel kind="return" value={r.status} variant="soft" />
              )}
              <ClaimRiskChip risk={more.guard?.risk} />
            </>
          }
          subtitle={[base.askedOn(fmt.when(r.requestedAt)), base.forOrder(r.order.number)].join(
            ' · ',
          )}
          lead={{ kind: 'icon', node: <ShieldCheck aria-hidden="true" /> }}
        />
      }
      nextStep={<WarrantyNextStep detail={r} onChanged={refresh} />}
      main={
        <>
          {testing && r.testResult ? (
            <WarrantyDecideCard key={r.testResult} {...shared} warranty={warranty} />
          ) : null}
          {r.status === 'resolved' && !reopened ? <WarrantyOutcomeCard {...shared} /> : null}
          {testing || r.testResult ? (
            <WarrantyTestCard
              detail={r}
              open={r.status === 'received' && !r.resolution}
              onChanged={refresh}
            />
          ) : null}
          <ClaimSerialNotice
            returnId={r.id}
            serial={r.serialNumber}
            stage={`${r.status} ${r.restockedAt ?? ''}`}
          />
          <WarrantyCoverCard detail={r} warranty={warranty} />
          <WarrantyProblemCard detail={r} />
          {r.pickupMethod || more.newOrder || r.sentBackAt ? (
            <ExchangeParcelsCard detail={r} more={more} />
          ) : null}
          <ClaimMessagesCard claimId={r.id} />
        </>
      }
      side={
        <>
          <AftercareProgressCard detail={r} more={more} />
          {r.status === 'cancelled' ? null : (
            <BrandClaimCard returnId={r.id} warranty={warranty} onChanged={refresh} />
          )}
          <AftercareGstCard more={more} />
          <AftercarePeopleCards detail={r} more={more} onChanged={refresh} />
        </>
      }
    />
  )
}
