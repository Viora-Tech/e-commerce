import { blocksCartContent as copy } from '../../data/blocks-theme-cart'
import type { BlocksCartView } from '../../types'
import { CART_SKIPPED } from './blocks-cart-look-styles'

type BlocksCartSkippedProps = { skipped: BlocksCartView['skipped'] }

/** After "Buy again": the order's items that could not go in the cart, over its lines. */
export default function BlocksCartSkipped({ skipped }: BlocksCartSkippedProps) {
  // Early returns
  if (!skipped || skipped.titles.length === 0) return null

  return (
    <div role="status" className={CART_SKIPPED}>
      <p className="m-0">{copy.ui.skipped}</p>
      <ul>
        {skipped.titles.map((title) => (
          <li key={title}>{title}</li>
        ))}
        {skipped.more > 0 ? <li>{copy.ui.skippedMore(skipped.more)}</li> : null}
      </ul>
    </div>
  )
}
