import { blocksSectionsContent as copy } from '../../data/blocks-theme-sections'
import Icon from '../icon'
import { CART_COUNT, HEADER_BUTTON } from './blocks-header-styles'
import BlocksIcon from './blocks-icon'
import { BK } from './blocks-theme-styles'

export type HeaderIconKind = 'search' | 'account' | 'cart'

export type BlocksHeaderIconProps = {
  id?: string | undefined
  kind: HeaderIconKind
  /** The cart's item count (the storefront hands it to the header group); cart only. */
  count?: number | undefined
  /** Cart only: draw the count bubble when the cart has items. */
  showCount?: boolean | undefined
  /** Fills with the text colour when pointed at; the cart is drawn as a trolley. */
  filled?: boolean | undefined
  /** With `filled`: the cart is a thin trolley without a basket's lines. */
  trolley?: boolean | undefined
}

const HREF: Record<HeaderIconKind, string> = {
  search: '/search',
  account: '/account',
  cart: '/cart',
}
const GLYPH = { search: 'search', account: 'user', cart: 'bag' } as const

/** A header icon link: the store's search page, the shopper's account, or the cart with its count. */
export default function BlocksHeaderIcon({
  id,
  kind,
  count = 0,
  showCount,
  filled,
  trolley,
}: BlocksHeaderIconProps) {
  // Render logic
  const bubble = kind === 'cart' && showCount !== false && count > 0
  const label = kind === 'cart' ? copy.icons.cart(count) : copy.icons[kind]

  return filled ? (
    <a
      data-block-id={id}
      href={HREF[kind]}
      aria-label={label}
      title={label}
      className={HEADER_BUTTON}
    >
      {kind === 'cart' && trolley ? (
        <Icon name="trolley" size={18} />
      ) : kind === 'cart' ? (
        <span className="inline-flex [&>svg]:size-[1.125rem] [&>svg]:text-inherit!">
          <BlocksIcon icon="cart" size="small" />
        </span>
      ) : (
        <Icon name={GLYPH[kind]} size={20} />
      )}
      {/* Always there, empty without items: an imported theme's cart script writes the count. */}
      {kind === 'cart' && showCount !== false ? (
        <span data-cart-count="" className={CART_COUNT}>
          {count > 0 ? String(count) : ''}
        </span>
      ) : null}
    </a>
  ) : (
    <a
      data-block-id={id}
      href={HREF[kind]}
      aria-label={label}
      title={label}
      className={`relative inline-flex size-10 shrink-0 items-center justify-center rounded-full text-(--foreground)! no-underline transition-colors hover:bg-(--muted) ${BK.focus}`}
    >
      <Icon name={GLYPH[kind]} size={20} />
      {bubble ? (
        <span className="absolute top-0.5 right-0.5 flex h-4 min-w-4 items-center justify-center rounded-full bg-(--primary) px-1 text-[0.625rem] leading-none font-semibold text-(--primary-foreground)">
          {count > 99 ? '99+' : count}
        </span>
      ) : null}
    </a>
  )
}
