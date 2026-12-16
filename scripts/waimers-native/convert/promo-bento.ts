/**
 * Promo bento (`sections/promo-bento.liquid`): picture and clip tiles of different sizes on a
 * page itself. One Mosaic of Tiles; each Tile holds its words.
 *
 * Sizes from `section-promo-bento.css`: rows of 300 px, 12 px between tiles.
 */
import { type Ctx, type LiquidProps, type Node, para, space, title } from './kit'

const text = (v: unknown) => (typeof v === 'string' ? v.trim() : '')
const url = (v: unknown, key = 'url') => text((v as Record<string, unknown> | null)?.[key])

function tile({ n }: Ctx, p: LiquidProps, s: Record<string, unknown>): Node {
  const title = text(s.title)
  const eyebrow = text(s.eyebrow)
  const subtitle = text(s.subtitle)
  const product = text(s.product)
  const words = s.show_text !== false && p.text_reveal !== 'none'
  return n(
    'KitTile',
    {
      _name: title || 'Tile',
      size: text(s.size) || 'small',
      collection: text(s.collection),
      link: text(s.link) || (product ? `/products/${product}` : ''),
      image: { url: url(s.image), alt: url(s.image, 'alt') },
      video: url(s.video),
      mobileVideo: url(s.video, 'mobileUrl'),
      fit: s.image_fit === 'contain' ? 'whole' : 'cover',
      shade: s.text_theme === 'dark' ? 'light' : 'dark',
      onHover: p.text_reveal === 'hover',
    },
    words
      ? [
          ...(eyebrow ? [n('BlocksText', { body: para(eyebrow), preset: 'h5' })] : []),
          ...(title ? [n('BlocksHeading', { text: title, size: 'h2', look: 'tightLarge' })] : []),
          ...(subtitle ? [n('BlocksText', { body: para(subtitle) })] : []),
        ]
      : [],
  )
}

export function promoBento(p: LiquidProps, ctx: Ctx): Node {
  const { n } = ctx
  const heading = text(p.heading)
  const line = text(p.subheading)
  return n(
    'KitSection',
    {
      direction: 'column',
      contentWidth: 'wide',
      paddingTop: space(p.padding_top, 64),
      paddingBottom: space(p.padding_bottom, 64),
    },
    [
      n(
        'BlocksGroup',
        {
          _name: 'Words and tiles',
          gap: 32,
        },
        [
          ...(heading || line
            ? [
                n('BlocksGroup', { gap: 8 }, [
                  ...(heading ? [title(ctx, heading)] : []),
                  ...(line ? [n('BlocksText', { body: para(line) })] : []),
                ]),
              ]
            : []),
          n(
            'KitMosaic',
            { rowHeight: 300, gap: 12 },
            (p.blocks ?? []).map((b) => tile(ctx, p, b.settings)),
          ),
        ],
      ),
    ],
  )
}
