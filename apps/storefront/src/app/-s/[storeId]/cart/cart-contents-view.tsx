import { type EmiOffersContext, Icon, Money } from '@commerce/blocks'
import { EmiOffersBlock } from '@commerce/blocks/app-parts'
import { CartBreakNudge } from '@commerce/blocks/quantity-breaks'
import type { CartLineView } from '@commerce/core'
import CartCheckoutLink from '@/components/cart/cart-checkout-link'
import CartNote from '@/components/cart/cart-note'
import DiscountCodeField from '@/components/cart/discount-code-field'
import FreeShippingProgress from '@/components/cart/free-shipping-progress'
import { cartContent as content } from '@/data/cart'
import type { CartDiscountView } from '@/lib/discount-view'
import CartLines from './cart-lines'

type CartContentsViewProps = {
  lines: CartLineView[]
  subtotalPaise: number
  /** Back to the shop inside the shopper's market (`/ae/collections`). */
  collectionsHref: string
  /** Items "Buy again" left out (sold out, hidden, not sold here), named above the lines. */
  reorderSkipped?: { titles: string[]; more: number } | undefined
  discount: CartDiscountView | null
  /** The cart after its discount. */
  totalPaise: number
  /** The shipping row's words: free, or worked out at checkout. */
  shippingLabel: string
  /** Theme settings → Cart → Free shipping bar, with the threshold the cart is measured against. */
  freeShippingPaise: number | null
  /** Theme settings → Cart → Order note. */
  orderNote: boolean
  /** The price checkout charges by UPI, when it takes money off. */
  upi: { totalPaise: number; savePaise: number } | null
  emi: EmiOffersContext | null
  paymentLabels: readonly string[]
  abroad: boolean
  /** The note under a line whose price went up since it was added, in the shopper's language. */
  priceChangedNote: string
}

/**
 * The cart page's main section once the cart has lines: the lines, the discount code and the
 * summary (`cart-contents.tsx` loads what it shows). Kept apart from the loading so the Rust
 * storefront's port (`apps/storefront-rs/src/pages/render/own/cart.rs`) is checked against
 * exactly what this draws (`tools/page_parity/gen_cart_page.tsx`).
 */
export default function CartContentsView({
  lines,
  subtotalPaise,
  collectionsHref,
  reorderSkipped,
  discount,
  totalPaise,
  shippingLabel,
  freeShippingPaise,
  orderNote,
  upi,
  emi,
  paymentLabels,
  abroad,
  priceChangedNote,
}: CartContentsViewProps) {
  // Render logic
  const discountPaise = discount?.amountPaise ?? 0
  // Subtotal and total agree with the lines' fixed catalog prices in a market (Markets › Catalogs).
  const priced = {
    lines: lines.map((l) => ({
      variantId: l.variantId,
      unitPricePaise: l.unitPricePaise,
      quantity: l.quantity,
      linePaise: l.linePaise,
    })),
    subtotalPaise,
  }

  return (
    <section className="section-cart page-width">
      <div className="cart-page__head">
        <a href={collectionsHref} className="cart-page__back" aria-label={content.continueShopping}>
          <Icon name="chevron-down" size={18} />
        </a>
        <h1 className="cart-page__title">
          {content.heading}
          <span className="cart-page__count">
            {content.itemCount(lines.reduce((n, l) => n + l.quantity, 0))}
          </span>
        </h1>
      </div>
      {reorderSkipped && reorderSkipped.titles.length > 0 ? (
        <div
          role="status"
          className="mb-6 flex flex-col gap-2 rounded-[var(--radius-card)] border border-line bg-surface p-4"
        >
          <p className="text-body">{content.reorderSkipped.heading}</p>
          <ul className="list-disc pl-5 text-small text-muted">
            {reorderSkipped.titles.map((title) => (
              <li key={title}>{title}</li>
            ))}
            {reorderSkipped.more > 0 ? (
              <li>{content.reorderSkipped.more(reorderSkipped.more)}</li>
            ) : null}
          </ul>
        </div>
      ) : null}
      <div className="cart-layout">
        <div className="cart-layout__lines">
          <CartBreakNudge nudge={discount?.nudge} className="mb-4!" />
          <CartLines lines={lines} breaks={discount?.breaks} priceChangedNote={priceChangedNote} />
        </div>
        <aside className="cart-layout__summary">
          <div className="cart-summary">
            <h2 className="cart-summary__heading">{content.summary}</h2>
            <DiscountCodeField discount={discount} />
            <div className="cart-summary__row">
              <span>{content.subtotal}</span>
              <span>
                <Money paise={subtotalPaise} cart={priced} />
              </span>
            </div>
            {discount?.label && discountPaise > 0 ? (
              <div className="cart-summary__row cart-summary__row--discount">
                <span>{discount.label}</span>
                <span>
                  −<Money paise={discountPaise} />
                </span>
              </div>
            ) : null}
            <div className="cart-summary__row">
              <span>{content.shipping}</span>
              <span>{shippingLabel}</span>
            </div>
            {freeShippingPaise !== null ? (
              <FreeShippingProgress thresholdPaise={freeShippingPaise} totalPaise={totalPaise} />
            ) : null}
            <div className="cart-summary__row cart-summary__row--total">
              <span>{content.total}</span>
              <span>
                <Money paise={totalPaise} cart={priced} />
              </span>
            </div>
            {upi ? (
              <div className="cart-summary__upi">
                <span>
                  {content.upiPay} <Money paise={upi.totalPaise} /> {content.upiWith}
                </span>
                <span className="cart-summary__upi-save">
                  {content.upiSave} <Money paise={upi.savePaise} />
                </span>
              </div>
            ) : null}
            {emi ? <EmiOffersBlock context={emi} layout="line" /> : null}
            {orderNote ? <CartNote /> : null}
            <p className="text-caption">
              {abroad ? content.taxesAtCheckoutAbroad : content.taxesAtCheckout}
            </p>
            <CartCheckoutLink className="btn btn--primary cart-summary__checkout">
              {content.checkout}
              <Icon name="arrow-right" size={16} />
            </CartCheckoutLink>
            <ul className="cart-summary__methods" aria-label={content.paymentMethods}>
              {paymentLabels.map((p) => (
                <li key={p} className="cart-summary__method">
                  {p}
                </li>
              ))}
            </ul>
          </div>
        </aside>
      </div>
      {/* Phones: the total and Check out pinned above the mobile dock, so the button shows on
          first view however long the cart is (section-cart.css hides the summary's own button
          there). `data-chat-tuck` keeps the chat button off it (`lib/launcher-tuck.ts`). */}
      <div className="cart-checkout-bar" data-chat-tuck="">
        <div className="cart-checkout-bar__total">
          <span className="cart-checkout-bar__label">{content.total}</span>
          <span className="cart-checkout-bar__amount">
            <Money paise={totalPaise} cart={priced} />
          </span>
        </div>
        <CartCheckoutLink className="btn btn--primary cart-checkout-bar__button">
          {content.checkout}
          <Icon name="arrow-right" size={16} />
        </CartCheckoutLink>
      </div>
    </section>
  )
}
