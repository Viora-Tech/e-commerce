import type { ReturnedWhy } from '@commerce/core/returned-unpaid'
import CheckoutIcon from '@/components/checkout/checkout-icon'
import { checkoutContent } from '@/data/checkout'
import { checkoutReturnedContent } from '@/data/checkout-returned'
import { checkoutReturnedContentHi } from '@/data/hi/checkout-returned'
import { whatsAppHelp } from '@/lib/whatsapp-help'

export type ReturnedPayment = {
  /** The gateway the shopper came back from (a provider id). */
  provider: string
  why: ReturnedWhy
  locale?: string | undefined
}

type CheckoutReturnedProps = {
  returned: ReturnedPayment
  /** The store's number, for the WhatsApp link. */
  phone: string | null | undefined
}

/**
 * Over the steps when a payment did not go through and the shopper is back to choose again:
 * which one, why, whether money is safe, and how to reach the store.
 */
export default function CheckoutReturned({ returned, phone }: CheckoutReturnedProps) {
  // Render logic
  const { provider, why, locale } = returned
  const copy = locale === 'hi' ? checkoutReturnedContentHi : checkoutReturnedContent
  const brands: Record<string, string> = checkoutContent.gatewayBrands
  const gateway = brands[provider] ?? copy.fallbackName
  const help = whatsAppHelp(phone)

  return (
    <section
      id="checkout-returned"
      role="status"
      className="flex items-start gap-3 rounded-ck border border-ck-line bg-ck-soft px-4 py-3.5"
    >
      <CheckoutIcon name="alert" className="mt-0.5! size-5 shrink-0 text-ck-warn" />
      <div className="flex min-w-0 flex-col gap-1">
        <h2 className="text-[0.9375rem]! leading-[1.375rem]! font-semibold! text-balance text-ck-ink">
          {copy.title[why](gateway)}
        </h2>
        <p className="text-[0.875rem] leading-5 text-pretty text-ck-muted">
          {copy.body[why](gateway)} {why === 'checking' ? null : copy.money}
        </p>
        {help ? (
          <a
            href={help}
            target="_blank"
            rel="noopener noreferrer"
            className="flex min-h-11 w-fit items-center gap-1.5 text-[0.875rem] leading-5 font-semibold text-ck-ink! no-underline outline-none hover:underline focus-visible:underline"
          >
            <CheckoutIcon name="whatsapp" className="size-4 text-ck-success" />
            {copy.help}
          </a>
        ) : null}
      </div>
    </section>
  )
}
