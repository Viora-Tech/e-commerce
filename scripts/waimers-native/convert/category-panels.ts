/**
 * Category panels (`sections/category-panels.liquid`, Aceternity's expandable cards): the section
 * heading over an Expanding panels row. Each panel is a collection: its picture, a line on top
 * (the block's text, else the collection's live product count), the title and "Shop" with an
 * arrow at the bottom, the whole panel linking to the collection.
 *
 * Sizes from `section-category-panels.css`: row clamp(520px, 46vw, 680px), 12 px gaps, the open
 * panel 3.2 times wider, 24 px inside, 170 px rows on a phone; heading 32 px below it.
 */
import { type Ctx, kicker, type LiquidProps, type Node, para, scheme, space, title } from './kit'

type Image = { url?: string; alt?: string }

const panel = (ctx: Ctx, s: Record<string, unknown>): Node | null => {
  const handle = typeof s.collection === 'string' ? s.collection : ''
  if (!handle) return null
  const image = (s.image ?? {}) as Image
  const name = String(s.title ?? '') || handle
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
        ctx.n('BlocksHeading', { text: name, size: 'h3', look: 'tight' }),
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
  const over = typeof p.kicker === 'string' ? p.kicker : ''
  const panels = (p.blocks ?? []).map((b) => panel(ctx, b.settings)).filter((x): x is Node => !!x)
  return ctx.n(
    'KitSection',
    {
      scheme: scheme(p),
      direction: 'column',
      gap: 32,
      contentWidth: 'wide',
      paddingTop: space(p.padding_top, 40),
      paddingBottom: space(p.padding_bottom, 40),
    },
    [
      ...(heading || over
        ? [
            ctx.n('BlocksGroup', { direction: 'column', align: 'start', gap: 12 }, [
              ...(over ? [kicker(ctx, over)] : []),
              ...(heading ? [title(ctx, heading, { look: 'tightLarge' })] : []),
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
