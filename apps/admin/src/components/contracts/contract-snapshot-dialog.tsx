'use client'

import type { ContractSnapshot, Signature } from '@commerce/core/contracts'
import { Button } from '@commerce/ui/shadcn/button'
import { Dialog, DialogDescription, DialogTitle } from '@commerce/ui/shadcn/dialog'
import { TableCell, TableRow } from '@commerce/ui/shadcn/table'
import DialogContent from '@/components/layout/dialog-content'
import DialogFooter from '@/components/layout/dialog-footer'
import DialogHeader from '@/components/layout/dialog-header'
import SimpleTable from '@/components/table/simple-table'
import { companyContractsContent, contractFormContent } from '@/data/contracts'
import { useCopy, useFormat } from '@/hooks/use-copy'
import ContractCopy from './contract-copy'
import { termsLine } from './contract-labels'

type ContractSnapshotDialogProps = {
  /** The copy to show; null while closed. */
  snapshot: ContractSnapshot | null
  signed?: { name: string; signature: Signature; at: Date | string } | null | undefined
  onClose: () => void
}

/** Everything the company reads: the text, the payment terms, the price list and the draft order. */
export default function ContractSnapshotDialog({
  snapshot,
  signed = null,
  onClose,
}: ContractSnapshotDialogProps) {
  // Hooks
  const { preview: copy, gets } = useCopy(contractFormContent)
  const { paymentTerms } = useCopy(companyContractsContent)
  const fmt = useFormat()

  // Helpers
  const itemName = (i: { title: string; variantTitle: string | null }) =>
    [i.title, i.variantTitle].filter(Boolean).join(' / ')

  // Render logic
  const prices = snapshot?.priceList
  const order = snapshot?.draftOrder

  return (
    <Dialog open={snapshot !== null} onOpenChange={(open) => !open && onClose()}>
      <DialogContent size="wide">
        <DialogHeader>
          <DialogTitle>{snapshot?.name ?? copy.title}</DialogTitle>
          <DialogDescription>
            {snapshot ? copy.from(snapshot.storeName, snapshot.companyName) : copy.body}
          </DialogDescription>
        </DialogHeader>
        {snapshot ? (
          <div className="flex flex-col gap-5">
            <p className="text-body text-foreground">
              {gets.terms(termsLine(paymentTerms.long, snapshot.paymentTerms))}
            </p>
            <ContractCopy snapshot={snapshot} signed={signed} />
            {prices ? (
              <section className="flex flex-col gap-2">
                <h3 className="text-body-strong text-ink-strong">{prices.name}</h3>
                <SimpleTable
                  density="compact"
                  label={prices.name}
                  columns={[
                    { key: 'product', label: copy.product },
                    { key: 'price', label: copy.price, align: 'end', className: 'w-32' },
                  ]}
                >
                  {prices.prices.map((p) => (
                    <TableRow key={p.variantId}>
                      <TableCell>{itemName(p)}</TableCell>
                      <TableCell className="text-right tabular-nums">
                        {fmt.money(p.pricePaise)}
                      </TableCell>
                    </TableRow>
                  ))}
                </SimpleTable>
              </section>
            ) : null}
            {order ? (
              <section className="flex flex-col gap-2">
                <h3 className="text-body-strong text-ink-strong">{gets.order(order.ref)}</h3>
                <SimpleTable
                  density="compact"
                  label={gets.order(order.ref)}
                  columns={[
                    { key: 'product', label: copy.product },
                    { key: 'quantity', label: copy.quantity, align: 'end', className: 'w-16' },
                    { key: 'amount', label: copy.amount, align: 'end', className: 'w-32' },
                  ]}
                >
                  {order.lines.map((l) => (
                    <TableRow key={l.n}>
                      <TableCell>{itemName(l)}</TableCell>
                      <TableCell className="text-right tabular-nums">{l.quantity}</TableCell>
                      <TableCell className="text-right tabular-nums">
                        {fmt.money(l.quantity * l.unitPricePaise)}
                      </TableCell>
                    </TableRow>
                  ))}
                  <TableRow>
                    <TableCell className="text-body-strong">{copy.total}</TableCell>
                    <TableCell />
                    <TableCell className="text-right text-body-strong tabular-nums">
                      {fmt.money(order.totalPaise)}
                    </TableCell>
                  </TableRow>
                </SimpleTable>
              </section>
            ) : null}
          </div>
        ) : null}
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>
            {copy.close}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
