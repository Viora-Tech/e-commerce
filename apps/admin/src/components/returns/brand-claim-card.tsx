'use client'

import { Send } from '@commerce/ui/icons'
import { Button } from '@commerce/ui/shadcn/button'
import { useState } from 'react'
import DataCard from '@/components/layout/data-card'
import KeyValueList from '@/components/layout/key-value-list'
import StatusChip from '@/components/layout/status-chip'
import type { ChipTone } from '@/components/status/tone'
import { brandClaimContent } from '@/data/warranty-claims'
import { useCopy, useFormat } from '@/hooks/use-copy'
import { api } from '@/lib/api-client'
import type { WarrantySide } from './aftercare-types'
import BrandAnswerDialog from './brand-answer-dialog'
import { daysBetween } from './brand-claim-days'
import BrandClaimDialog from './brand-claim-dialog'
import { useReturnAction } from './use-return-action'

type BrandClaimCardProps = { returnId: string; warranty: WarrantySide; onChanged: () => void }

const TONE = {
  none: 'neutral',
  waiting: 'info',
  approved: 'success',
  declined: 'danger',
} as const satisfies Record<string, ChipTone>

/** The shop's own claim to the brand for the faulty item. The customer never sees it. */
export default function BrandClaimCard({ returnId, warranty, onChanged }: BrandClaimCardProps) {
  // Hooks
  const copy = useCopy(brandClaimContent)
  const fmt = useFormat()
  const [dialog, setDialog] = useState<'send' | 'answer' | null>(null)
  const { busy, act } = useReturnAction(onChanged)

  // Event handlers
  const handleSaved = () => {
    setDialog(null)
    onChanged()
  }
  const handleAgain = () =>
    act(async () => {
      await api.aftercare.askBrandAgain({ id: returnId })
      return copy.askedAgain
    })

  // Render logic
  const claim = warranty.brand
  const state = claim?.status ?? 'none'
  const brand = claim?.brand ?? warranty.cover?.brand ?? null
  const answered = claim?.answeredAt
    ? `${fmt.date(claim.answeredAt)} · ${copy.afterDays(daysBetween(claim.sentAt, claim.answeredAt))}`
    : ''
  const [first, second] = claim?.profitOrders ?? []

  return (
    <DataCard
      title={
        <>
          {copy.title}
          <StatusChip tone={TONE[state]}>{copy.states[state]}</StatusChip>
        </>
      }
      bodyClassName="flex flex-col items-start gap-3"
    >
      {claim ? (
        <KeyValueList
          rows={[
            { label: copy.sendDialog.brand, value: claim.brand },
            {
              label: copy.sentOn,
              value: `${fmt.date(claim.sentAt)} · ${copy.daysAgo(daysBetween(claim.sentAt, new Date()))}`,
              hidden: state !== 'waiting',
            },
            { label: copy.answeredOn, value: answered, hidden: state === 'waiting' },
            {
              label: copy.askedFor,
              value: fmt.money(claim.askedPaise),
              hidden: state !== 'waiting',
            },
            {
              label: copy.credit,
              value: copy.creditOf(fmt.money(claim.creditPaise ?? 0), fmt.money(claim.askedPaise)),
              hidden: state !== 'approved',
            },
            {
              label: copy.how,
              value: claim.creditMethod ? copy.methods[claim.creditMethod] : '',
              hidden: state !== 'approved' || !claim.creditMethod,
            },
            { label: copy.why, value: claim.declineReason, hidden: state !== 'declined' },
            {
              label: copy.claimNumber,
              value: claim.claimNumber,
              copy: true,
              hidden: !claim.claimNumber,
            },
          ]}
        />
      ) : (
        <p className="text-body">{brand ? copy.ask(brand) : copy.askUnknown}</p>
      )}
      {state === 'approved' ? (
        <p className="text-caption text-muted-foreground">
          {first && second ? copy.addedTo(first, second) : copy.notAdded}
        </p>
      ) : state === 'declined' ? (
        <p className="text-caption text-muted-foreground">{copy.noCredit}</p>
      ) : null}
      <div className="flex flex-wrap gap-2">
        {state === 'none' ? (
          <Button variant="outline" onClick={() => setDialog('send')}>
            <Send aria-hidden="true" />
            {copy.markSent}
          </Button>
        ) : null}
        {state === 'waiting' ? (
          <>
            <Button onClick={() => setDialog('answer')}>{copy.addAnswer}</Button>
            <Button variant="outline" onClick={() => setDialog('send')}>
              {copy.edit}
            </Button>
          </>
        ) : null}
        {state === 'approved' ? (
          <Button variant="outline" onClick={() => setDialog('answer')}>
            {copy.edit}
          </Button>
        ) : null}
        {state === 'declined' ? (
          <Button variant="outline" loading={busy} onClick={handleAgain}>
            {copy.again}
          </Button>
        ) : null}
      </div>
      {dialog === 'send' ? (
        <BrandClaimDialog
          returnId={returnId}
          brands={warranty.brands}
          brand={brand}
          askedPaise={claim?.askedPaise ?? warranty.costPaise}
          claimNumber={claim?.claimNumber ?? null}
          onClose={() => setDialog(null)}
          onSaved={handleSaved}
        />
      ) : null}
      {dialog === 'answer' && claim ? (
        <BrandAnswerDialog
          returnId={returnId}
          askedPaise={claim.askedPaise}
          creditPaise={claim.creditPaise}
          creditMethod={claim.creditMethod}
          claimNumber={claim.claimNumber}
          onClose={() => setDialog(null)}
          onSaved={handleSaved}
        />
      ) : null}
    </DataCard>
  )
}
