'use client'

import { formatSignedMoney } from '@commerce/money'
import Link from '@/components/layout/link'
import SectionHead from '@/components/layout/section-head'
import Timeline, { type TimelineItem } from '@/components/layout/timeline'
import { giftCardDetailContent } from '@/data/gift-card-detail'
import { useCopy } from '@/hooks/use-copy'
import { formatPaise } from '@/lib/money'
import { routes } from '@/lib/routes'

type Transaction = {
  id: string
  kind: 'issue' | 'debit' | 'refund' | 'adjustment'
  amountPaise: number
  balanceAfterPaise: number
  note: string | null
  author: string | null
  createdAt: Date | string
  orderId: string | null
  orderNumber: number | null
}

type GiftCardTimelineProps = {
  transactions: Transaction[]
  /** When the code was last emailed, shown as its own event. */
  deliveredAt: Date | string | null
}

const TONE = {
  issue: 'success',
  debit: 'neutral',
  refund: 'success',
  adjustment: 'neutral',
} as const

const time = (d: Date | string) => new Date(d).getTime()

/** Shopify's gift card Timeline: every balance movement and the email, newest first. */
export default function GiftCardTimeline({ transactions, deliveredAt }: GiftCardTimelineProps) {
  // Hooks
  const copy = useCopy(giftCardDetailContent.timeline)

  // Render logic
  const moves: (TimelineItem & { sort: number })[] = transactions.map((t) => {
    const amount =
      t.kind === 'adjustment'
        ? formatSignedMoney(t.amountPaise)
        : formatPaise(Math.abs(t.amountPaise))
    const extra = [
      t.note,
      t.author ? copy.by(t.author) : null,
      copy.balanceAfter(formatPaise(t.balanceAfterPaise)),
    ]
      .filter(Boolean)
      .join(' · ')
    return {
      id: t.id,
      sort: time(t.createdAt),
      at: t.createdAt,
      tone: TONE[t.kind],
      title: (
        <span>
          {copy[t.kind](amount)}
          {t.orderId && t.orderNumber ? (
            <>
              {' '}
              <Link href={routes.orders.detail(t.orderId)} className="text-link hover:underline">
                {copy.order(t.orderNumber)}
              </Link>
            </>
          ) : null}
        </span>
      ),
      detail: extra,
    }
  })
  const emailed = deliveredAt
    ? [{ id: 'emailed', sort: time(deliveredAt), at: deliveredAt, title: copy.emailed }]
    : []
  const items = [...moves, ...emailed].sort((a, b) => b.sort - a.sort)

  return (
    <section className="flex flex-col gap-3">
      <SectionHead title={copy.heading} />
      {items.length ? (
        <Timeline items={items} />
      ) : (
        <p className="text-body text-muted-foreground">{copy.empty}</p>
      )}
    </section>
  )
}
