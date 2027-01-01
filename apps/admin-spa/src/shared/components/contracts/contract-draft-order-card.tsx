'use client'

import { FileText } from '@commerce/ui/icons'
import { Button } from '@commerce/ui/shadcn/button'
import { Dialog, DialogDescription, DialogTitle } from '@commerce/ui/shadcn/dialog'
import { useState } from 'react'
import DataCard from '@/components/layout/data-card'
import DialogContent from '@/components/layout/dialog-content'
import DialogFooter from '@/components/layout/dialog-footer'
import DialogHeader from '@/components/layout/dialog-header'
import { contractFormContent } from '@/data/contracts'
import { useCopy, useFormat } from '@/hooks/use-copy'
import type { ContractOptions } from './contract-types'

type ContractDraftOrderCardProps = {
  draftOrderId: string
  orders: ContractOptions['draftOrders']
  onChange: (draftOrderId: string) => void
}

/** The draft order sent with the contract, if any. Signing never places it. */
export default function ContractDraftOrderCard({
  draftOrderId,
  orders,
  onChange,
}: ContractDraftOrderCardProps) {
  // Hooks
  const { order: copy } = useCopy(contractFormContent)
  const fmt = useFormat()
  const [picking, setPicking] = useState(false)

  // Helpers
  const line = (o: ContractOptions['draftOrders'][number]) =>
    copy.line(o.itemCount, fmt.pattern(o.createdAt, { day: 'numeric', month: 'short' }))

  // Event handlers
  const handlePick = (id: string) => {
    onChange(id)
    setPicking(false)
  }

  // Render logic
  const picked = orders.find((o) => o.id === draftOrderId)

  return (
    <DataCard
      title={copy.heading}
      subtitle={copy.optional}
      bodyClassName="flex flex-col gap-3"
      action={
        <Button variant="ghost" size="sm" onClick={() => setPicking(true)}>
          {picked ? copy.change : copy.add}
        </Button>
      }
    >
      {picked ? (
        <div className="flex items-center gap-3 rounded-lg border border-border bg-background p-4">
          <FileText className="size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
          <div className="flex min-w-0 flex-1 flex-col">
            <span className="truncate text-body-strong text-ink-strong">
              {copy.title(picked.ref)}
            </span>
            <span className="truncate text-caption text-muted-foreground">{line(picked)}</span>
          </div>
          <Button variant="ghost" size="sm" onClick={() => onChange('')}>
            {copy.remove}
          </Button>
        </div>
      ) : null}
      <p className="text-caption text-muted-foreground">{copy.hint}</p>
      <Dialog open={picking} onOpenChange={setPicking}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{copy.pickTitle}</DialogTitle>
            <DialogDescription>{orders.length > 0 ? copy.pickBody : copy.none}</DialogDescription>
          </DialogHeader>
          {orders.length > 0 ? (
            <ul className="flex flex-col gap-2">
              {orders.map((o) => (
                <li key={o.id}>
                  <Button
                    variant="outline"
                    className="h-auto w-full justify-between gap-3 py-3 text-left"
                    aria-pressed={o.id === draftOrderId}
                    onClick={() => handlePick(o.id)}
                  >
                    <span className="flex min-w-0 flex-col">
                      <span className="text-body-strong">{copy.title(o.ref)}</span>
                      <span className="truncate text-caption text-muted-foreground">{line(o)}</span>
                    </span>
                    <span className="text-body tabular-nums">{fmt.money(o.totalPaise)}</span>
                  </Button>
                </li>
              ))}
            </ul>
          ) : null}
          <DialogFooter>
            <Button variant="outline" onClick={() => setPicking(false)}>
              {copy.cancel}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </DataCard>
  )
}
