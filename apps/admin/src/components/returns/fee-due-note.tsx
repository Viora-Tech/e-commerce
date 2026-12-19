'use client'

import { Button } from '@commerce/ui/shadcn/button'
import { exchangeDetailContent } from '@/data/aftercare'
import { useCopy } from '@/hooks/use-copy'
import { api } from '@/lib/api-client'
import { useReturnAction } from './use-return-action'

type FeeDueNoteProps = {
  returnId: string
  title: string
  body: string
  onChanged: () => void
}

/** A fee (or repair price) the customer owes: staff take it themselves, then note it here. */
export default function FeeDueNote({ returnId, title, body, onChanged }: FeeDueNoteProps) {
  // Hooks
  const { swap: copy } = useCopy(exchangeDetailContent)
  const { busy, act } = useReturnAction(onChanged)

  // Event handlers
  const handleSettle = (how: 'paid' | 'waived') =>
    act(async () => {
      await api.aftercare.settleFee({ id: returnId, how })
      return how === 'paid' ? copy.paidDone : copy.waived
    })

  return (
    <div className="flex flex-col gap-3 rounded-lg border border-warning/30 bg-warning-soft p-4">
      <div className="flex flex-col gap-0.5">
        <p className="text-body font-medium text-ink-strong">{title}</p>
        <p className="text-caption text-muted-foreground">{body}</p>
      </div>
      <div className="flex flex-wrap gap-2">
        <Button size="sm" loading={busy} onClick={() => handleSettle('paid')}>
          {copy.markPaid}
        </Button>
        <Button size="sm" variant="outline" disabled={busy} onClick={() => handleSettle('waived')}>
          {copy.waive}
        </Button>
      </div>
    </div>
  )
}
