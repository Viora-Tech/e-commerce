'use client'

import type { returnActions } from '@commerce/core/returns'
import { CancelCircle, CheckIcon, PackageCheck, PackageOpen, Truck, Undo } from '@commerce/ui/icons'
import { Button } from '@commerce/ui/shadcn/button'
import { useState } from 'react'
import NextStepBanner from '@/components/layout/next-step-banner'
import { returnDetailContent } from '@/data/returns'
import { useCopy } from '@/hooks/use-copy'
import PickupDialog from './pickup-dialog'
import ReceiveDialog from './receive-dialog'
import RejectDialog, { type RejectWords } from './reject-dialog'
import type { ReturnDetail } from './return-types'

type ReturnDecisionCardProps = {
  detail: ReturnDetail
  can: ReturnType<typeof returnActions>
  onChanged: () => void
  /** An exchange or a warranty claim: its own words for the decision and for its arrival. */
  words?: {
    heading: string
    body: string
    approve: string
    receiveHeading: string
    receiveBody: string
    decline: RejectWords
  }
}

/**
 * Figma "Return · Your decision": the banner above the columns with the one next step before
 * the parcel arrives (approve or decline, arrange the pickup, mark it received).
 */
export default function ReturnDecisionCard({
  detail,
  can,
  onChanged,
  words,
}: ReturnDecisionCardProps) {
  // Hooks
  const copy = useCopy(returnDetailContent)
  const [pickup, setPickup] = useState<'approve' | 'arrange' | null>(null)
  const [rejecting, setRejecting] = useState(false)
  const [receiving, setReceiving] = useState(false)

  // Helpers
  const done = (close: () => void) => () => {
    close()
    onChanged()
  }

  // Render logic
  const d = { ...copy.decision, ...words }
  const deciding = words ? can.approve : can.approve || can.reject
  const banner = deciding
    ? { eyebrow: d.title, title: d.heading, body: d.body, icon: <Undo aria-hidden="true" /> }
    : can.arrangePickup
      ? {
          eyebrow: d.nextEyebrow,
          title: d.pickupHeading,
          body: d.pickupBody,
          icon: <Truck aria-hidden="true" />,
        }
      : {
          eyebrow: d.nextEyebrow,
          title: d.receiveHeading,
          body: d.receiveBody,
          icon: <PackageOpen aria-hidden="true" />,
        }

  return (
    <>
      <NextStepBanner
        tone={deciding ? 'attention' : 'action'}
        eyebrow={banner.eyebrow}
        title={banner.title}
        body={banner.body}
        icon={banner.icon}
        actions={
          <>
            {can.reject ? (
              <Button variant="outline" onClick={() => setRejecting(true)}>
                <CancelCircle aria-hidden="true" />
                {d.reject}
              </Button>
            ) : null}
            {can.arrangePickup ? (
              <Button variant="outline" onClick={() => setPickup('arrange')}>
                <Truck aria-hidden="true" />
                {copy.arrange}
              </Button>
            ) : null}
            {can.approve ? (
              <Button onClick={() => setPickup('approve')}>
                <CheckIcon aria-hidden="true" />
                {d.approve}
              </Button>
            ) : null}
            {can.receive ? (
              <Button onClick={() => setReceiving(true)}>
                <PackageCheck aria-hidden="true" />
                {copy.receive.button}
              </Button>
            ) : null}
          </>
        }
      />
      <PickupDialog
        detail={detail}
        mode={pickup}
        approveTitle={words?.approve}
        onClose={() => setPickup(null)}
        onDone={done(() => setPickup(null))}
      />
      <RejectDialog
        returnId={detail.id}
        open={rejecting}
        words={words?.decline}
        onClose={() => setRejecting(false)}
        onDone={done(() => setRejecting(false))}
      />
      <ReceiveDialog
        returnId={detail.id}
        open={receiving}
        restockByDefault={detail.policy.restockAutomatically}
        faulty={detail.kind === 'warranty'}
        onClose={() => setReceiving(false)}
        onDone={done(() => setReceiving(false))}
      />
    </>
  )
}
