import { blocksSectionsContent as copy } from '../../data/blocks-theme-sections'
import Icon from '../icon'
import { BK } from './blocks-theme-styles'

export type HeaderIconKind = 'search' | 'account' | 'cart'

export type BlocksHeaderIconProps = {
  id?: string | undefined
  kind: HeaderIconKind
  /** The cart's item count (the storefront hands it to the header group); cart only. */
  count?: number | undefined
  /** Cart only: draw the count bubble when the cart has items. */
  showCount?: boolean | undefined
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
}: BlocksHeaderIconProps) {
  // Render logic
  const bubble = kind === 'cart' && showCount !== false && count > 0
  const label = kind === 'cart' ? copy.icons.cart(count) : copy.icons[kind]

  return (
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
