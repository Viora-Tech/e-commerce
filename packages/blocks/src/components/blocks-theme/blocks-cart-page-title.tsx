import { blocksCartContent as copy } from '../../data/blocks-theme-cart'
import type { BlocksCartView } from '../../types'
import Icon from '../icon'
import { CART_TITLE_TIGHT } from './blocks-cart-look-styles'
import { CART_TITLE } from './blocks-cart-styles'
import { BK } from './blocks-theme-styles'

type BlocksCartPageTitleProps = {
  view: BlocksCartView | undefined
  heading: string
  showCount: boolean
  look?: 'plain' | 'tight' | undefined
  /** A round arrow back to the shop, while the cart has items. */
  showBack?: boolean | undefined
}

/** The cart page's title and how many items are in it. */
export default function BlocksCartPageTitle({
  view,
  heading,
  showCount,
  look = 'plain',
  showBack = false,
}: BlocksCartPageTitleProps) {
  // Render logic
  const items = view?.itemCount ?? 0
  const tight = look === 'tight'
  const S = tight ? CART_TITLE_TIGHT : CART_TITLE
  const words = (
    <>
      <h1 className={S.heading}>{heading}</h1>
      {showCount && items > 0 ? <span className={S.count}>{copy.ui.count(items)}</span> : null}
    </>
  )

  return (
    <div className={S.root}>
      {showBack && view && items > 0 ? (
        <a href={view.shopHref} className={`${CART_TITLE_TIGHT.back} ${BK.focus}`}>
          <span className="sr-only">{copy.ui.back}</span>
          <span aria-hidden className="rotate-90">
            <Icon name="chevron-down" size={18} />
          </span>
        </a>
      ) : null}
      {tight ? <div className={CART_TITLE_TIGHT.words}>{words}</div> : words}
    </div>
  )
}
