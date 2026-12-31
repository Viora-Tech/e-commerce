import { thankYouContent } from '@/data/checkout'
import { CK_BUTTON_PRIMARY, CK_BUTTON_SECONDARY } from '@/lib/checkout-classes'

type ChooseAnotherPaymentProps = {
  /** Pay this same order through the store's gateway; without it, the way back to checkout. */
  action?: (() => Promise<void>) | undefined
  /** The signed way back to checkout for this order (`/checkout/back`). */
  href?: string | undefined
}

/** "Choose another payment method" on an order whose payment did not go through. */
export default function ChooseAnotherPayment({ action, href }: ChooseAnotherPaymentProps) {
  // Early returns
  if (href) {
    return (
      <a href={href} className={`${CK_BUTTON_SECONDARY} h-13! min-w-fit flex-1 no-underline`}>
        {thankYouContent.chooseAnother}
      </a>
    )
  }
  if (!action) {
    return (
      <a href="/checkout" className={`${CK_BUTTON_PRIMARY} min-w-fit flex-1 no-underline`}>
        {thankYouContent.chooseAnother}
      </a>
    )
  }

  return (
    <form action={action} className="min-w-fit flex-1">
      <button type="submit" className={`${CK_BUTTON_SECONDARY} h-13! w-full`}>
        {thankYouContent.chooseAnother}
      </button>
    </form>
  )
}
