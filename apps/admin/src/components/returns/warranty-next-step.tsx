'use client'

import { feeDue, returnActions } from '@commerce/core/returns'
import { Settings, Truck } from '@commerce/ui/icons'
import { Button } from '@commerce/ui/shadcn/button'
import { useState } from 'react'
import NextStepBanner from '@/components/layout/next-step-banner'
import { exchangeDetailContent } from '@/data/aftercare'
import { returnDetailContent } from '@/data/returns'
import { warrantyDetailContent } from '@/data/warranty-claims'
import { useCopy, useFormat } from '@/hooks/use-copy'
import FeeDueNote from './fee-due-note'
import ReturnDecisionCard from './return-decision-card'
import type { ReturnDetail } from './return-types'
import SendBackDialog from './send-back-dialog'

type WarrantyNextStepProps = { detail: ReturnDetail; onChanged: () => void }

/** The banner over a claim: decide, receive, then (repaired or declined) send the item back. */
export default function WarrantyNextStep({ detail: r, onChanged }: WarrantyNextStepProps) {
  // Hooks
  const copy = useCopy(warrantyDetailContent)
  const words = useCopy(exchangeDetailContent)
  const { decision } = useCopy(returnDetailContent)
  const fmt = useFormat()
  const [sending, setSending] = useState(false)

  // Event handlers
  const handleSent = () => {
    setSending(false)
    onChanged()
  }

  // Early returns
  const can = returnActions(r)
  if (can.approve || can.arrangePickup || can.receive) {
    return (
      <ReturnDecisionCard
        detail={r}
        can={can}
        onChanged={onChanged}
        words={{
          heading: words.approve.claimHeading,
          body: words.approve.claimBody,
          approve: words.approve.claimButton,
          receiveHeading: words.receive.claimHeading,
          receiveBody: words.receive.claimBody,
          decline: {
            title: words.reject.claimTitle,
            confirm: words.reject.claimConfirm,
            placeholder: words.reject.placeholder,
          },
        }}
      />
    )
  }
  const declined = r.status === 'rejected' && r.receivedAt !== null
  const repairing = r.status === 'received' && r.resolution === 'repair'
  if (r.sentBackAt || (!declined && !repairing)) return null
  if (repairing && feeDue(r)) {
    return (
      <FeeDueNote
        returnId={r.id}
        title={copy.decide.paymentDue(fmt.money(r.feePaise ?? 0))}
        body={copy.decide.paymentDueBody}
        onChanged={onChanged}
      />
    )
  }

  // Render logic
  return (
    <>
      <NextStepBanner
        tone="action"
        eyebrow={decision.nextEyebrow}
        title={declined ? copy.sendBack.declinedHeading : copy.decide.repairing}
        body={declined ? copy.sendBack.declinedBody : copy.decide.repairingBody}
        icon={declined ? <Truck aria-hidden="true" /> : <Settings aria-hidden="true" />}
        actions={<Button onClick={() => setSending(true)}>{copy.sendBack.title}</Button>}
      />
      <SendBackDialog
        returnId={r.id}
        open={sending}
        onClose={() => setSending(false)}
        onDone={handleSent}
      />
    </>
  )
}
