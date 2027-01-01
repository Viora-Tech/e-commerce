'use client'

import { returnActions } from '@commerce/core/returns'
import { ArrowRight } from '@commerce/ui/icons'
import { Button } from '@commerce/ui/shadcn/button'
import DataCard from '@/components/layout/data-card'
import TotalsList from '@/components/layout/totals-list'
import { exchangeDetailContent } from '@/data/aftercare'
import { useCopy, useFormat } from '@/hooks/use-copy'
import { api } from '@/lib/api-client'
import { type AftercareCardProps, type ExchangeSide, variantName } from './aftercare-types'
import FeeDueNote from './fee-due-note'
import RestockButton from './restock-button'
import SwapItemBox from './swap-item-box'
import { useReturnAction } from './use-return-action'

type ExchangeSwapCardProps = AftercareCardProps & { exchange: ExchangeSide }

/** What comes back, what goes out, the fee, and until when the new item is held. */
export default function ExchangeSwapCard({
  detail: r,
  more,
  exchange,
  onChanged,
}: ExchangeSwapCardProps) {
  // Hooks
  const { swap: copy } = useCopy(exchangeDetailContent)
  const fmt = useFormat()
  const { busy, act } = useReturnAction(onChanged)

  // Event handlers
  const handleHold = () =>
    act(async () => {
      const row = await api.aftercare.holdLonger({ id: r.id })
      return copy.heldDone(fmt.date(row.heldUntil ?? new Date()))
    })

  // Render logic
  const line = exchange.lines[0]
  const old = r.lines.find((l) => l.id === line?.orderLineId) ?? r.lines[0]
  const swaps = r.preferredResolution === 'exchange'
  const price = old ? fmt.money(old.unitPricePaise) : ''
  const title = line?.title ?? ''
  const wanted = variantName(line?.wanted, title)
  const heldItem = `${line?.quantity ?? 1} × ${wanted}`
  const deciding = r.status === 'requested'
  const open = swaps && !more.newOrder && ['approved', 'in_transit', 'received'].includes(r.status)
  const until = r.heldUntil ? fmt.date(r.heldUntil) : ''

  return (
    <DataCard
      title={copy.title}
      action={
        r.receivedAt && (returnActions(r).restock || r.restockedAt) ? (
          <RestockButton detail={r} onChanged={onChanged} />
        ) : undefined
      }
      bodyClassName="flex flex-col gap-4"
    >
      <div className="flex flex-col items-stretch gap-3 sm:flex-row sm:items-center">
        <SwapItemBox
          label={copy.back}
          imageUrl={old?.imageUrl ?? null}
          title={title}
          note={[variantName(line?.from, ''), price].filter(Boolean).join(' · ')}
        />
        {swaps ? (
          <>
            <ArrowRight
              aria-hidden="true"
              className="size-4 shrink-0 rotate-90 self-center text-muted-foreground sm:rotate-0"
            />
            <SwapItemBox
              label={exchange.soldOut && deciding ? copy.soldOut : copy.out}
              imageUrl={old?.imageUrl ?? null}
              title={title}
              note={[variantName(line?.wanted, ''), price].filter(Boolean).join(' · ')}
            />
          </>
        ) : null}
      </div>
      {swaps ? (
        <TotalsList
          lines={[
            { label: copy.difference, value: fmt.money(0) },
            ...(r.feePaise
              ? [
                  {
                    label: copy.fee,
                    value: `${fmt.money(r.feePaise)} · ${more.feeDue ? copy.feeDue : copy.feePaid}`,
                  },
                ]
              : []),
          ]}
        />
      ) : null}
      {open && more.feeDue ? (
        <FeeDueNote
          returnId={r.id}
          title={`${copy.fee}: ${fmt.money(r.feePaise ?? 0)}`}
          body={copy.feeHint}
          onChanged={onChanged}
        />
      ) : null}
      {open && r.heldUntil ? (
        <div className="flex flex-wrap items-center justify-between gap-3 border-t border-hairline pt-4">
          <div className="flex min-w-0 flex-col gap-0.5">
            <p className="text-body font-medium text-ink-strong">
              {more.held ? copy.held(heldItem, until) : copy.notHeld(heldItem, until)}
            </p>
            <p className="text-caption text-muted-foreground">
              {more.held ? copy.heldHint : copy.notHeldHint}
            </p>
          </div>
          <Button variant="outline" loading={busy} onClick={handleHold}>
            {more.held ? copy.holdLonger : copy.holdAgain}
          </Button>
        </div>
      ) : null}
    </DataCard>
  )
}
