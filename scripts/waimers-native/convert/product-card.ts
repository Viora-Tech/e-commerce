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
}

export function productCard(ctx: Ctx, { hideBrand = false }: CardOptions = {}): Node {
  const { n } = ctx
  return n('BlocksProductCard', { ratio: 'square', radius: 'theme', gap: 8, even: true }, [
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
        gap: 4,
        padding: { top: 4, bottom: 0, left: 0, right: 0 },
      },
      [
        n('BlocksCardTitle', { size: 'small', lines: 'two', reserve: true, hideBrand }),
        n('BlocksCardRating', { showValue: true, showCount: true, accent: true }),
      ],
    ),
    n('BlocksGroup', { _name: 'Buy', direction: 'column', gap: 12 }, [
      n('BlocksCardPrice', { saving: true, showFrom: false, font: 'heading' }),
      n('BlocksCardQuickAdd', {
        variant: 'dark',
        label: 'Add to cart',
        preorderOpens: true,
        size: 'tall',
        caps: true,
      }),
    ]),
  ])
}
