'use client'

import { Button } from '@commerce/ui/shadcn/button'
import PageHeader from '@/components/layout/page-header'
import StatusChip from '@/components/layout/status-chip'
import { quantityBreaksContent } from '@/data/quantity-breaks'
import { useCopy, useFormat } from '@/hooks/use-copy'
import { useRouter } from '@/lib/navigation'
import { routes } from '@/lib/routes'
import type { LoadedDeal } from './deal-form'
import { STATE_TONE, scopeLine } from './deal-words'
import { useDealActions } from './use-deal-actions'

type DealHeaderProps = {
  /** Null for a new deal. */
  deal: LoadedDeal | null
  numbers: { orders: number; addedPaise: number } | null
  /** Unsaved changes: the other actions wait, since they work on the saved deal. */
  dirty: boolean
  saving: boolean
  onSave: () => void
  /** The deal was paused or turned on. */
  onChanged: () => void
}

const DEALS = routes.apps.page('quantity-breaks', 'deals')

/** The deal's title, status and what it did so far, with Delete, Duplicate, Pause and Save. */
export default function DealHeader({
  deal,
  numbers,
  dirty,
  saving,
  onSave,
  onChanged,
}: DealHeaderProps) {
  // Hooks
  const copy = useCopy(quantityBreaksContent)
  const f = useFormat()
  const router = useRouter()
  const actions = useDealActions(
    { id: deal?.id ?? '', name: deal?.name ?? '' },
    ({ copyId, gone }) => {
      if (copyId) router.push(`${DEALS}/${copyId}`)
      else if (gone) router.push(DEALS)
      else onChanged()
    },
  )

  // Render logic
  const c = copy.deal
  const back = { label: c.back, href: DEALS }
  const save = { dirty: dirty || !deal, saving, onSave, label: c.save }
  if (!deal) return <PageHeader title={c.newTitle} back={back} save={save} />
  const orders = numbers?.orders ?? 0
  const paused = deal.state === 'paused'
  return (
    <>
      <PageHeader
        title={deal.name}
        back={back}
        badges={<StatusChip tone={STATE_TONE[deal.state]}>{copy.states[deal.state]}</StatusChip>}
        summary={c.line(
          scopeLine(deal.appliesTo, deal.targets.length, copy),
          f.date(deal.startsAt ?? deal.createdAt),
          c.orders(f.number(orders), orders === 1),
          f.moneyWhole(numbers?.addedPaise ?? 0),
        )}
        actions={
          <>
            <Button variant="outline" disabled={actions.busy} onClick={actions.askRemove}>
              {copy.actions.remove}
            </Button>
            <Button
              variant="outline"
              disabled={actions.busy || dirty}
              onClick={actions.handleDuplicate}
            >
              {copy.actions.duplicate}
            </Button>
            {deal.state === 'ended' ? null : (
              <Button
                variant="outline"
                disabled={actions.busy || dirty}
                onClick={() => actions.handleLive(paused)}
              >
                {paused ? copy.actions.resume : copy.actions.pause}
              </Button>
            )}
          </>
        }
        save={save}
      />
      {actions.confirm}
    </>
  )
}
