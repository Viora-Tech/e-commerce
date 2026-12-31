'use client'

import type { DocumentSnapshot, Party } from '@commerce/invoices'
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@commerce/ui/shadcn/table'
import DataCard from '@/components/layout/data-card'
import { gstInvoiceLinesContent } from '@/data/gst-invoice-lines'
import { gstCustomerPaidContent } from '@/data/gst-invoices'
import { useCopy } from '@/hooks/use-copy'
import { formatPaise, formatShopperMoney } from '@/lib/money'
import { CELL, HEAD } from './table-classes'

type InvoiceLinesCardProps = {
  snapshot: DocumentSnapshot
}

const NUM = 'text-right tabular-nums'

function PartyBlock({ label, party }: { label: string; party: Party }) {
  const copy = useCopy(gstInvoiceLinesContent)
  return (
    <div className="flex min-w-0 flex-col gap-0.5">
      <p className="text-caption text-muted-foreground">{label}</p>
      <p className="text-body font-medium">{party.name}</p>
      {party.address.map((line) => (
        <p key={line} className="text-body text-muted-foreground">
          {line}
        </p>
      ))}
      {party.phone ? <p className="text-body text-muted-foreground">{party.phone}</p> : null}
      {party.gstin ? <p className="text-body">{copy.gstin(party.gstin)}</p> : null}
    </div>
  )
}

/**
 * What the invoice bills, as printed: bill-to / ship-to, each line with its HSN, GST rate,
 * taxable value and tax, then the CGST/SGST (or IGST) and invoice totals. Read from the
 * document's snapshot, so it always matches the PDF: an invoice made in the customer's currency
 * shows that currency, and its rupee value under the total.
 */
export default function InvoiceLinesCard({ snapshot: s }: InvoiceLinesCardProps) {
  // Hooks
  const copy = useCopy(gstInvoiceLinesContent)
  const paidCopy = useCopy(gstCustomerPaidContent)

  // Helpers
  const taxOf = (l: DocumentSnapshot['lines'][number]) => l.cgstPaise + l.sgstPaise + l.igstPaise
  const money = (minor: number) =>
    s.inCurrency ? formatShopperMoney(minor, s.inCurrency.currency) : formatPaise(minor)

  // Render logic
  const { lines, totals: t } = s.inCurrency ?? s
  const hasDiscount = t.discountPaise > 0
  const totals: { label: string; value: number }[] = [
    { label: copy.taxable, value: t.taxablePaise },
    ...(s.interState
      ? [{ label: copy.igst, value: t.igstPaise }]
      : [
          { label: copy.cgst, value: t.cgstPaise },
          { label: copy.sgst, value: t.sgstPaise },
        ]),
    { label: copy.totalTax, value: t.taxPaise },
  ]

  return (
    <DataCard title={copy.title} bodyClassName="flex flex-col gap-5">
      <div className="grid gap-4 sm:grid-cols-2">
        <PartyBlock label={copy.billTo} party={s.buyer} />
        {s.shipTo ? <PartyBlock label={copy.shipTo} party={s.shipTo} /> : null}
      </div>
      {s.placeOfSupply ? (
        <p className="mt-2 text-caption text-muted-foreground">
          {copy.placeOfSupply(s.placeOfSupply.name)}
        </p>
      ) : null}
      <div className="mt-4 overflow-x-auto rounded-md border border-line">
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead className={HEAD}>{copy.item}</TableHead>
              <TableHead className={HEAD}>{copy.hsn}</TableHead>
              <TableHead className={`${HEAD} ${NUM}`}>{copy.qty}</TableHead>
              <TableHead className={`${HEAD} ${NUM}`}>{copy.rate}</TableHead>
              {hasDiscount ? (
                <TableHead className={`${HEAD} ${NUM}`}>{copy.lineDiscount}</TableHead>
              ) : null}
              <TableHead className={`${HEAD} ${NUM}`}>{copy.taxable}</TableHead>
              <TableHead className={`${HEAD} ${NUM}`}>{copy.tax}</TableHead>
              <TableHead className={`${HEAD} ${NUM}`}>{copy.total}</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {lines.map((l, i) => (
              <TableRow key={l.orderLineId ?? `${l.description}-${i}`}>
                <TableCell className={CELL}>
                  <span className="block max-w-[22rem] truncate">{l.description}</span>
                  {l.sku ? (
                    <span className="block font-mono text-caption text-muted-foreground">
                      {copy.sku(l.sku)}
                    </span>
                  ) : null}
                </TableCell>
                <TableCell className={`${CELL} tabular-nums`}>
                  {l.hsn || <span className="text-muted-foreground">{copy.noHsn}</span>}
                </TableCell>
                <TableCell className={`${CELL} ${NUM}`}>{l.quantity}</TableCell>
                <TableCell className={`${CELL} ${NUM}`}>{l.ratePercent}%</TableCell>
                {hasDiscount ? (
                  <TableCell className={`${CELL} ${NUM}`}>
                    {l.discountPaise > 0 ? `−${money(l.discountPaise)}` : '—'}
                  </TableCell>
                ) : null}
                <TableCell className={`${CELL} ${NUM}`}>{money(l.taxablePaise)}</TableCell>
                <TableCell className={`${CELL} ${NUM}`}>{money(taxOf(l))}</TableCell>
                <TableCell className={`${CELL} ${NUM}`}>{money(l.totalPaise)}</TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </div>
      <dl className="mt-4 ml-auto flex w-full max-w-[20rem] flex-col gap-1.5">
        {t.discountPaise > 0 ? (
          <>
            <div className="flex justify-between text-body">
              <dt className="text-muted-foreground">{copy.gross}</dt>
              <dd className="tabular-nums">{money(t.grossPaise)}</dd>
            </div>
            <div className="flex justify-between text-body">
              <dt className="text-muted-foreground">{copy.discount(s.discountLabel)}</dt>
              <dd className="tabular-nums">−{money(t.discountPaise)}</dd>
            </div>
          </>
        ) : null}
        {totals.map((row) => (
          <div key={row.label} className="flex justify-between text-body">
            <dt className="text-muted-foreground">{row.label}</dt>
            <dd className="tabular-nums">{money(row.value)}</dd>
          </div>
        ))}
        <div className="flex justify-between border-t border-line pt-1.5 text-body font-medium">
          <dt>{copy.invoiceTotal}</dt>
          <dd className="tabular-nums">{money(t.totalPaise)}</dd>
        </div>
        {s.inCurrency ? (
          <div className="flex justify-between text-body">
            <dt className="text-muted-foreground">{paidCopy.rupeeValue}</dt>
            <dd className="tabular-nums">{formatPaise(s.totals.totalPaise)}</dd>
          </div>
        ) : null}
      </dl>
    </DataCard>
  )
}
