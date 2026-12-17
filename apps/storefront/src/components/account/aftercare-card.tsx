import Link from 'next/link'
import CheckoutIcon from '@/components/checkout/checkout-icon'
import { aftercareContent } from '@/data/aftercare'
import { ACCOUNT_CARD, ACCOUNT_CARD_TITLE } from '@/lib/account-classes'

type AftercareCardProps = {
  orderNumber: number
  /** Until when each can be asked for, written out; null when it is not allowed. */
  returnUntil: string | null
  exchangeUntil: string | null
  /** Each covered item with the day its warranty ends; empty when no claim is allowed. */
  covered: { title: string; until: string }[]
}

const copy = aftercareContent.card

/** "Something not right?" on the order page: a return or exchange, and a warranty claim. */
export default function AftercareCard({
  orderNumber,
  returnUntil,
  exchangeUntil,
  covered,
}: AftercareCardProps) {
  // Render logic
  const base = `/account/orders/${orderNumber}`
  const until = exchangeUntil ?? returnUntil
  const choices = [
    {
      href: exchangeUntil ? `${base}/exchange` : `${base}/return`,
      title: exchangeUntil ? (returnUntil ? copy.both : copy.exchangeOnly) : copy.returnOnly,
      body: exchangeUntil ? (returnUntil ? copy.bothBody : copy.exchangeBody) : copy.returnBody,
      note: until ? copy.until(until) : '',
    },
    {
      href: `${base}/warranty`,
      title: copy.claim,
      body: copy.claimBody,
      note: covered.map((c) => copy.itemUntil(c.title, c.until)).join(' · '),
    },
  ].filter((c) => c.note)

  return (
    <section className={ACCOUNT_CARD} aria-labelledby="order-aftercare">
      <h2 id="order-aftercare" className={ACCOUNT_CARD_TITLE}>
        {copy.title}
      </h2>
      {choices.map((c) => (
        <Link
          key={c.href}
          href={c.href}
          className="flex items-center justify-between gap-3 rounded-ck border border-ck-line bg-ck-soft px-4 py-3.5 text-ck-ink! no-underline outline-none transition-colors duration-150 hover:border-ck-muted/50 focus-visible:[box-shadow:0_0_0_3px_var(--ck-ring)] motion-reduce:transition-none"
        >
          <span className="flex min-w-0 flex-col gap-1">
            <span className="text-[1rem] font-medium">{c.title}</span>
            <span className="text-[0.875rem] text-ck-muted">{c.body}</span>
            <span className="text-[0.8125rem]">{c.note}</span>
          </span>
          <CheckoutIcon name="chevron" className="size-4 shrink-0 -rotate-90 text-ck-muted" />
        </Link>
      ))}
    </section>
  )
}
