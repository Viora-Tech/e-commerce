/**
 * Promo bento (`sections/promo-bento.liquid`): picture and clip tiles of different sizes on a
 * rounded panel in the section's own colour. One Mosaic of Tiles; each Tile holds its words.
 *
 * Sizes from `section-promo-bento.css`: panel padding 40 px (16 on a phone), radius 16, rows of
 * 300 px, 16 px between tiles.
 */
import { type Ctx, type LiquidProps, type Node, para, px } from './kit'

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
          ...(title ? [n('BlocksHeading', { text: title, size: 'h3' })] : []),
          ...(subtitle ? [n('BlocksText', { body: para(subtitle) })] : []),
        ]
      : [],
  )
}

export function promoBento(p: LiquidProps, ctx: Ctx): Node {
  const { n } = ctx
  const heading = text(p.heading)
  const line = text(p.subheading)
  const ground = ctx.colours(text(p.color_scheme)).background
  return n(
    'KitSection',
    {
      direction: 'column',
      contentWidth: 'wide',
      paddingTop: px(p.padding_top, 64),
      paddingBottom: px(p.padding_bottom, 64),
    },
    [
      n(
        'BlocksGroup',
        {
          _name: 'Panel',
          gap: 32,
          padding: { top: 40, bottom: 40, left: 40, right: 40 },
          phonePadding: 16,
          radius: '16',
          colours: { background: ground },
        },
        [
          ...(heading || line
            ? [
                n('BlocksGroup', { gap: 8 }, [
                  ...(heading ? [n('BlocksHeading', { text: heading, size: 'h2' })] : []),
                  ...(line ? [n('BlocksText', { body: para(line) })] : []),
                ]),
              ]
            : []),
          n(
            'KitMosaic',
            { rowHeight: 300, gap: 16 },
            (p.blocks ?? []).map((b) => tile(ctx, p, b.settings)),
          ),
        ],
      ),
    ],
  )
}
