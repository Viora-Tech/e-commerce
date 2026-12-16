/**
 * The product page's smaller sections: the size guide and size table (shown for products with
 * their sizes filled in), related products and the floating Add to cart card.
 */
import { type Ctx, type LiquidProps, type Node, px, scheme, space, title } from './kit'
import { productCard } from './product-card'

const text = (v: unknown) => (typeof v === 'string' ? v.trim() : '')

/** The size blocks bring the space under them, so a product without sizes has no gap. */
const plain = (ctx: Ctx, child: Node) =>
  ctx.n(
    'KitSection',
    { direction: 'column', contentWidth: 'wide', paddingTop: 0, paddingBottom: 0 },
    [child],
  )

export const sizeGuide = (p: LiquidProps, ctx: Ctx): Node =>
  plain(
    ctx,
    ctx.n('KitSizeGuide', {
      heading: text(p.heading),
      field: 'size_guide',
      measure: text(p.measure_label),
      unit: text(p.measure_unit),
      dims: text(p.dims_label),
      tags: text(p.tags_label),
      weight: text(p.weight_label),
      note: text(p.note),
    }),
  )

export const sizeTable = (p: LiquidProps, ctx: Ctx): Node =>
  plain(
    ctx,
    ctx.n('KitSizeTable', {
      heading: text(p.heading),
      field: 'size_table',
      showUnits: p.show_units !== false,
      note: text(p.note),
    }),
  )

export function relatedProducts(p: LiquidProps, ctx: Ctx): Node {
  const heading = text(p.heading)
  return ctx.n(
    'KitSection',
    {
      scheme: scheme(p),
      direction: 'column',
      gap: 24,
      contentWidth: 'wide',
      // Half of it is under the tabs, where the accessories' shadow falls.
      paddingTop: space(p.padding_top, 64) - 48,
      paddingBottom: space(p.padding_bottom, 64),
    },
    [
      ...(heading ? [title(ctx, heading, { look: 'tightSmall' })] : []),
      ctx.n(
        'BlocksProductGrid',
        {
          source: 'closest',
          limit: px(p.products_to_show, 4),
          columns: 4,
          phoneColumns: '2',
          gap: 16,
          phoneGap: 16,
        },
        [productCard(ctx)],
      ),
    ],
  )
}

export const stickyAtc = (p: LiquidProps, { n }: Ctx): Node =>
  n('StickyAtc', { placement: p.placement === 'bar' ? 'bar' : 'corner', look: 'glass' })
