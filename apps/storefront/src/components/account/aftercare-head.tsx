import Link from 'next/link'
import CheckoutIcon from '@/components/checkout/checkout-icon'
import { aftercareContent } from '@/data/aftercare'
import { ACCOUNT_INTRO, ACCOUNT_LINK, ACCOUNT_TITLE } from '@/lib/account-classes'

type AftercareHeadProps = { orderNumber: number; title: string; intro: string }

/** The top of the exchange, claim and request pages: back to the order, the title and a line. */
export default function AftercareHead({ orderNumber, title, intro }: AftercareHeadProps) {
  return (
    <header className="flex flex-col gap-1.5">
      <Link
        href={`/account/orders/${orderNumber}`}
        className={`${ACCOUNT_LINK} -my-2 self-start text-ck-muted!`}
      >
        <CheckoutIcon name="back" className="size-3.5" />
        {aftercareContent.back}
      </Link>
      <h1 className={ACCOUNT_TITLE}>{title}</h1>
      <p className={ACCOUNT_INTRO}>{intro}</p>
    </header>
  )
}
