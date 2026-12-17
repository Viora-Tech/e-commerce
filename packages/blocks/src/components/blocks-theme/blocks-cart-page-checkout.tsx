import { blocksCartContent as copy } from '../../data/blocks-theme-cart'
import type { BlocksCartView } from '../../types'
import Icon from '../icon'
import Money from '../money'
import BlocksCartCheckoutLink from './blocks-cart-checkout-link'
import { PHONE_BAR } from './blocks-cart-look-styles'
import BlocksCartPayMarks from './blocks-cart-pay-marks'
import { CHECKOUT } from './blocks-cart-styles'

type BlocksCartPageCheckoutProps = {
  view: BlocksCartView
  label: string
  showMethods: boolean
  /** `raised`: a taller lit button with an arrow, and the ways to pay as logos. */
  look?: 'plain' | 'raised' | undefined
  /** On a phone, the total and the button pinned to the bottom of the screen instead. */
  phoneBar?: boolean | undefined
}

/** The Check out button (the storefront's own checkout start) and the ways to pay under it. */
export default function BlocksCartPageCheckout({
  view,
  label,
  showMethods,
  look = 'plain',
  phoneBar = false,
}: BlocksCartPageCheckoutProps) {
  // Early returns
  if (view.lines.length === 0) return null

  // Render logic
  const raised = look === 'raised'
  const words = (
    <>
      {label}
      {raised ? <Icon name="arrow-right" size={16} /> : null}
    </>
  )
  const methods = showMethods && view.paymentLabels.length > 0

  return (
    <div className={raised ? 'flex w-full flex-col gap-4' : CHECKOUT.root}>
      <BlocksCartCheckoutLink
        raised={raised}
        className={phoneBar ? `w-full ${PHONE_BAR.hide}` : 'w-full'}
      >
        {words}
      </BlocksCartCheckoutLink>
      {methods && raised ? <BlocksCartPayMarks labels={view.paymentLabels} /> : null}
      {methods && !raised ? (
        <ul className={CHECKOUT.methods} aria-label={copy.ui.payWith}>
          {view.paymentLabels.map((m) => (
            <li key={m} className={CHECKOUT.method}>
              {m}
            </li>
          ))}
        </ul>
      ) : null}
      {phoneBar ? (
        // `data-chat-tuck` keeps the storefront's chat button off it.
        <div className={PHONE_BAR.root} data-chat-tuck="" data-slot="checkout-bar">
          <div className={PHONE_BAR.total}>
            <span className={PHONE_BAR.label}>{copy.ui.total}</span>
            <span className={PHONE_BAR.amount}>
              <Money
                paise={view.totalPaise}
                cart={{ lines: view.lines, subtotalPaise: view.subtotalPaise }}
              />
            </span>
          </div>
          <BlocksCartCheckoutLink raised={raised} className="min-w-0 flex-1">
            {words}
          </BlocksCartCheckoutLink>
        </div>
      ) : null}
    </div>
  )
}
