'use client'

import { maskedGiftCardCode } from '@commerce/core/gift-cards'
import { dayStart } from '@commerce/dates'
import { Gift, Pencil } from '@commerce/ui/icons'
import { Button } from '@commerce/ui/shadcn/button'
import { useState } from 'react'
import DataCard from '@/components/layout/data-card'
import LabeledGroup from '@/components/layout/labeled-group'
import { giftCardDetailContent } from '@/data/gift-card-detail'
import { useCopy } from '@/hooks/use-copy'
import { formatPattern } from '@/lib/format-date'
import { formatPaise } from '@/lib/money'
import EditExpiryDialog from './edit-expiry-dialog'

type GiftCardSummaryProps = {
  card: {
    id: string
    lastCharacters: string
    expiresOn: string | null
    today: string
    recipientName: string | null
    recipientEmail: string | null
    customerEmail: string | null
    message: string | null
    usageLimit: number | null
    useCount: number
    balancePaise: number
    initialValuePaise: number
  }
  onChanged: () => Promise<void>
}

const DATE = { day: 'numeric', month: 'long', year: 'numeric' } as const

/**
 * The top of a gift card's page, as Shopify lays it out: the masked code with a pencil (edit
 * the expiry), a card with expiry, recipient and usage beside a gift tile, then a card with
 * the current and initial balance side by side.
 */
export default function GiftCardSummary({ card, onChanged }: GiftCardSummaryProps) {
  // Hooks
  const copy = useCopy(giftCardDetailContent)
  const [editing, setEditing] = useState(false)

  // Render logic
  const s = copy.summary
  const recipient =
    card.recipientEmail && card.recipientEmail !== card.customerEmail
      ? [card.recipientName, card.recipientEmail].filter(Boolean).join(', ')
      : null

  return (
    <div className="flex flex-col gap-3">
      <div className="flex items-center justify-between gap-2">
        <p className="font-mono text-body-strong tracking-wide text-ink-strong">
          {maskedGiftCardCode(card.lastCharacters)}
        </p>
        <Button
          variant="ghost"
          size="icon-sm"
          aria-label={s.editExpiry}
          onClick={() => setEditing(true)}
        >
          <Pencil aria-hidden="true" />
        </Button>
      </div>
      <DataCard>
        <div className="flex items-start justify-between gap-4">
          <div className="grid flex-1 grid-cols-1 gap-4 sm:grid-cols-3">
            <LabeledGroup label={s.expiry}>
              <span className="text-body">
                {card.expiresOn ? formatPattern(dayStart(card.expiresOn), DATE) : s.never}
              </span>
            </LabeledGroup>
            <LabeledGroup label={s.recipient}>
              <span className="text-body break-words">{recipient ?? s.none}</span>
            </LabeledGroup>
            <LabeledGroup label={s.usage}>
              <span className="text-body">
                {card.usageLimit === null && card.useCount === 0
                  ? s.noLimit
                  : s.used(card.useCount, card.usageLimit)}
              </span>
            </LabeledGroup>
          </div>
          <span
            aria-hidden="true"
            className="hidden h-12 w-18 shrink-0 items-center justify-center rounded-md bg-primary-soft text-primary sm:flex [&_svg]:size-6"
          >
            <Gift />
          </span>
        </div>
        {card.message ? (
          <LabeledGroup label={s.message} className="mt-4 border-border border-t pt-4">
            <p className="text-body whitespace-pre-line">{card.message}</p>
          </LabeledGroup>
        ) : null}
      </DataCard>
      <DataCard>
        <div className="grid grid-cols-2 divide-x divide-border">
          <div className="flex flex-col gap-1 pr-4">
            <span className="text-period font-medium text-muted-foreground">
              {copy.balance.current}
            </span>
            <span className="text-stat text-ink-strong tabular-nums">
              {formatPaise(card.balancePaise)}
            </span>
          </div>
          <div className="flex flex-col gap-1 pl-4">
            <span className="text-period font-medium text-muted-foreground">
              {copy.balance.initial}
            </span>
            <span className="text-stat text-ink-strong tabular-nums">
              {formatPaise(card.initialValuePaise)}
            </span>
          </div>
        </div>
      </DataCard>
      <EditExpiryDialog
        open={editing}
        onOpenChange={setEditing}
        card={card}
        onChanged={onChanged}
      />
    </div>
  )
}
