/** Hindi overlay for checkout's changed-total words (`data/checkout-total.ts`): keys left out read in English. */
import type { checkoutTotalContent } from '../checkout-total'

export const checkoutTotalContentHi: Partial<typeof checkoutTotalContent> = {
  totalChanged: (total) => `कुल रकम बदलकर ${total} हो गई है। कृपया इसे देखकर फिर से भुगतान करें।`,
  payNowChanged: (amount) =>
    `अभी चुकाने की रकम बदलकर ${amount} हो गई है। कृपया इसे देखकर फिर से भुगतान करें।`,
}
