import { blocksCartContent as copy } from '../../data/blocks-theme-cart'
import type { BlocksCartView } from '../../types'
import { CHECKOUT } from './blocks-cart-styles'
import { BK, BUTTON } from './blocks-theme-styles'

type BlocksCartPageCheckoutProps = {
  view: BlocksCartView
  label: string
  showMethods: boolean
}

/** The Check out button (the storefront's own checkout start) and the ways to pay under it. */
export default function BlocksCartPageCheckout({
  view,
  label,
  showMethods,
}: BlocksCartPageCheckoutProps) {
  // Early returns
  if (view.lines.length === 0) return null

  return (
    <div className={CHECKOUT.root}>
      <a
        href="/checkout/start"
        className={`${BUTTON.base} ${BUTTON.default} ${BK.focus} w-full`}
        data-slot="checkout"
      >
        {label}
      </a>
      {showMethods && view.paymentLabels.length > 0 ? (
        <ul className={CHECKOUT.methods} aria-label={copy.ui.payWith}>
          {view.paymentLabels.map((m) => (
            <li key={m} className={CHECKOUT.method}>
              {m}
            </li>
          ))}
        </ul>
      ) : null}
    </div>
  )
}
