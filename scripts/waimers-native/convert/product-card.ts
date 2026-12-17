/**
 * Waimers' product card (`snippets/card-product.liquid`, `component-card.css`) as the shared card
 * blocks: a square picture whose white ground blends into the card panel and which slides through
 * the next three as the pointer moves, the stock badge and the heart on it, then the name (two
 * lines kept), the rating, and at the bottom of the row the price and the add to cart button.
 */
import type { Ctx, Node } from './kit'

type CardOptions = {
  /** The theme leaves the brand out of names on a collection's own tab. */
  hideBrand?: boolean
  /** "From" before the price of a product with several; live writes it on the search page alone. */
  showFrom?: boolean
  /** Live's search page leaves the button out. */
  button?: boolean
}

export function productCard(
  ctx: Ctx,
  { hideBrand = false, showFrom = false, button = true }: CardOptions = {},
): Node {
  const { n } = ctx
  return n('BlocksProductCard', { ratio: 'square', gap: 0, even: true, boxed: true }, [
    n('BlocksCardImage', {
      hover: 'none',
      scrub: true,
      scrubLook: 'strip',
      pictures: 4,
      blend: true,
    }),
    n('BlocksCardBadge', { kind: 'stock' }),
    n('BlocksCardWishlist'),
    n(
      'BlocksGroup',
      {
        _name: 'Details',
        direction: 'column',
        gap: 6,
      },
      [
        n('BlocksCardTitle', { size: 'small', lines: 'two', reserve: true, hideBrand }),
        n('BlocksCardRating', { showValue: true, showCount: true, accent: true }),
        n('BlocksCardPrice', { saving: true, showFrom, font: 'heading' }),
      ],
    ),
    ...(button
      ? [n('BlocksCardQuickAdd', { variant: 'default', label: 'Add to cart', preorderOpens: true })]
      : []),
  ])
}
