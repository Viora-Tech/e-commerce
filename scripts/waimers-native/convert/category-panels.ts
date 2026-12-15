/**
 * Category panels (`sections/category-panels.liquid`, Aceternity's expandable cards): the section
 * heading over an Expanding panels row. Each panel is a collection: its picture, a line on top
 * (the block's text, else the collection's live product count), the title and "Shop" with an
 * arrow at the bottom, the whole panel linking to the collection.
 *
 * Sizes from `section-category-panels.css`: row clamp(520px, 46vw, 680px), 12 px gaps, the open
 * panel 3.2 times wider, 24 px inside, 170 px rows on a phone; heading 32 px below it.
 */
import { type Ctx, type LiquidProps, type Node, para, px, scheme } from './kit'

type Image = { url?: string; alt?: string }

const panel = (ctx: Ctx, s: Record<string, unknown>): Node | null => {
  const handle = typeof s.collection === 'string' ? s.collection : ''
  if (!handle) return null
  const image = (s.image ?? {}) as Image
  const title = String(s.title ?? '') || handle
  const text = typeof s.text === 'string' ? s.text : ''
  const top = text
    ? ctx.n('BlocksText', { body: para(text), tone: 'full' })
    : ctx.n('KitStockCount', {
        collection: handle,
        counts: 'all',
        text: '{count} products',
        icon: '',
        link: false,
        strong: false,
      })
  return ctx.n(
    'KitPanel',
    {
      image: { url: image.url ?? '', alt: image.alt ?? '' },
      link: `/collections/${handle}`,
      shade: true,
      justify: 'between',
      padding: 24,
      gap: 8,
    },
    [
      top,
      ctx.n('BlocksGroup', { direction: 'column', align: 'start', gap: 8 }, [
        ctx.n('BlocksHeading', { text: title, size: 'h3' }),
        ctx.n('BlocksGroup', { direction: 'row', align: 'center', gap: 6, stackOnPhone: false }, [
          ctx.n('BlocksText', { body: '<p><strong>Shop</strong></p>', tone: 'full' }),
          ctx.n('BlocksIcon', { icon: 'arrowRight', size: 'small', label: '' }),
        ]),
      ]),
    ],
  )
}

export function categoryPanels(p: LiquidProps, ctx: Ctx): Node {
  const heading = typeof p.heading === 'string' ? p.heading : ''
  const kicker = typeof p.kicker === 'string' ? p.kicker : ''
  const panels = (p.blocks ?? []).map((b) => panel(ctx, b.settings)).filter((x): x is Node => !!x)
  return ctx.n(
    'KitSection',
    {
      scheme: scheme(p),
      direction: 'column',
      gap: 32,
      contentWidth: 'wide',
      paddingTop: px(p.padding_top, 40),
      paddingBottom: px(p.padding_bottom, 40),
    },
    [
      ...(heading || kicker
        ? [
            // Centred on the home page (the theme's base.css keys it to this section's id).
            ctx.n('BlocksGroup', { direction: 'column', align: 'center', gap: 12 }, [
              ...(kicker ? [ctx.n('BlocksText', { body: para(kicker), preset: 'h6' })] : []),
              ...(heading ? [ctx.n('BlocksHeading', { text: heading, size: 'h2' })] : []),
            ]),
          ]
        : []),
      ctx.n(
        'KitPanels',
        { minHeight: 520, maxHeight: 680, phoneHeight: 170, gap: 12, grow: 3.2 },
        panels,
      ),
    ],
  )
}
