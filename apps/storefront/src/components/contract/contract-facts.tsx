'use client'

import { contractDay } from '@commerce/core/contracts'
import { formatMoney } from '@commerce/money'
import { type ReactNode, useState } from 'react'
import { CK_CARD, CK_LINK } from '@/lib/checkout-classes'
import type { ContractView } from '@/lib/contract-view'
import { useContractCopy } from '@/lib/use-contract-copy'

type ContractFactsProps = { contract: ContractView; locale: string }

type Fact = { id: string; label: string; value: string; more?: ReactNode }

/** Payment, prices, order and dates in a few rows; See opens the price list and the order. */
export default function ContractFacts({ contract, locale }: ContractFactsProps) {
  // Hooks
  const { facts: copy, payment } = useContractCopy(locale)
  const [open, setOpen] = useState<string | null>(null)

  // Helpers
  const paymentLine = (terms: string) => {
    if (terms === 'receipt' || terms === 'fulfillment') return payment[terms]
    const days = /^net_(\d+)$/.exec(terms)?.[1]
    return days ? payment.net(days) : payment.agreed
  }

  // Render logic
  const { priceList, order, endsOn } = contract
  const rows: Fact[] = [
    { id: 'payment', label: copy.payment, value: paymentLine(contract.paymentTerms) },
    ...(priceList
      ? [
          {
            id: 'prices',
            label: copy.prices,
            value: priceList.name,
            more: (
              <ul className="flex flex-col gap-2">
                {priceList.rows.map((r, i) => (
                  // biome-ignore lint/suspicious/noArrayIndexKey: a frozen list; two products may share a name
                  <li key={i} className="flex justify-between gap-4">
                    <span className="min-w-0 break-words">{r.name}</span>
                    <span className="shrink-0 tabular-nums">
                      {formatMoney(r.pricePaise, 'INR')}
                    </span>
                  </li>
                ))}
              </ul>
            ),
          },
        ]
      : []),
    ...(order
      ? [
          {
            id: 'order',
            label: copy.order,
            value: copy.draftOrder(order.ref),
            more: (
              <div className="flex flex-col gap-2">
                <ul className="flex flex-col gap-2">
                  {order.rows.map((r, i) => (
                    // biome-ignore lint/suspicious/noArrayIndexKey: a frozen list; a product may be on it twice
                    <li key={i} className="flex justify-between gap-4">
                      <span className="min-w-0 break-words">
                        {copy.quantity(r.quantity)} {r.name}
                      </span>
                      <span className="shrink-0 tabular-nums">
                        {formatMoney(r.amountPaise, 'INR')}
                      </span>
                    </li>
                  ))}
                </ul>
                <p className="flex justify-between gap-4 font-medium">
                  <span>{copy.total}</span>
                  <span className="tabular-nums">{formatMoney(order.totalPaise, 'INR')}</span>
                </p>
                <p className="text-ck-muted">{copy.orderNote}</p>
              </div>
            ),
          },
        ]
      : []),
    { id: 'starts', label: copy.starts, value: contractDay(contract.startsOn) },
    { id: 'ends', label: copy.ends, value: endsOn ? contractDay(endsOn) : copy.noEnd },
  ]

  return (
    <dl className={`${CK_CARD} flex flex-col divide-y divide-ck-line`}>
      {rows.map((r) => (
        <div key={r.id} className="flex flex-wrap items-center gap-x-3 px-4 py-3">
          <dt className="w-16 shrink-0 text-[0.8125rem] text-ck-muted">{r.label}</dt>
          <dd className="min-w-0 flex-1 break-words">{r.value}</dd>
          {r.more ? (
            <dd className="shrink-0">
              <button
                type="button"
                className={CK_LINK}
                aria-expanded={open === r.id}
                aria-label={open === r.id ? copy.hideWhat(r.value) : copy.seeWhat(r.value)}
                onClick={() => setOpen(open === r.id ? null : r.id)}
              >
                {open === r.id ? copy.hide : copy.see}
              </button>
            </dd>
          ) : null}
          {r.more && open === r.id ? (
            <dd className="mt-3! max-h-80 w-full overflow-y-auto overscroll-contain rounded-ck bg-ck-canvas p-3 text-[0.875rem]">
              {r.more}
            </dd>
          ) : null}
        </div>
      ))}
    </dl>
  )
}
