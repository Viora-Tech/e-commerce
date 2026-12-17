import type { ShopperRequest } from '@commerce/core'
import Link from 'next/link'
import CheckoutIcon from '@/components/checkout/checkout-icon'
import { formatAccountDate } from '@/data/account'
import { aftercareContent } from '@/data/aftercare'
import { returnsContent } from '@/data/returns'
import { ACCOUNT_CARD, ACCOUNT_CARD_TITLE, ACCOUNT_ROWS } from '@/lib/account-classes'
import StatusPill from './status-pill'

type RequestsCardProps = { requests: ShopperRequest[]; orderNumber: number; timeZone: string }

const copy = aftercareContent.list

const tone = (r: ShopperRequest) =>
  r.status === 'rejected' || r.status === 'cancelled'
    ? 'bad'
    : r.status === 'resolved'
      ? 'good'
      : 'neutral'

/** The order's exchanges and warranty claims, each opening its own page. */
export default function RequestsCard({ requests, orderNumber, timeZone }: RequestsCardProps) {
  // Render logic
  return (
    <section className={ACCOUNT_CARD} aria-labelledby="order-requests">
      <h2 id="order-requests" className={ACCOUNT_CARD_TITLE}>
        {copy.title}
      </h2>
      <ul className={ACCOUNT_ROWS}>
        {requests.map((r) => (
          <li key={r.id}>
            <Link
              href={`/account/orders/${orderNumber}/requests/${r.number}`}
              className="flex min-h-14 items-center justify-between gap-3 rounded-sm py-3 text-ck-ink! no-underline outline-none focus-visible:[box-shadow:0_0_0_3px_var(--ck-ring)]"
            >
              <span className="flex min-w-0 flex-col gap-0.5">
                <span className="text-[0.9375rem] font-medium">
                  {copy[r.kind]} {r.label}
                </span>
                <span className="text-[0.8125rem] text-ck-muted">
                  {r.offer ? copy.answer : formatAccountDate(r.requestedAt, timeZone)}
                </span>
              </span>
              <span className="flex shrink-0 items-center gap-2">
                <StatusPill
                  label={r.offer ? copy.waitingForYou : returnsContent.status[r.status]}
                  tone={tone(r)}
                />
                <CheckoutIcon name="chevron" className="size-4 -rotate-90 text-ck-muted" />
              </span>
            </Link>
          </li>
        ))}
      </ul>
    </section>
  )
}
