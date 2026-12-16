/**
 * Logo carousel, "Brands we carry" (`sections/logo-carousel.liquid`): a small centred label in a
 * hairline, over a row of brands that drifts past, fading into both sides. Each brand is a Brand
 * tile: its collection's picture, name and link, unless the theme's block sets its own.
 *
 * Sizes from `section-logo-carousel.css`: 32 px under the label, 48 px between brands, tiles
 * 200 px wide (150 on a phone). The theme's other two displays ("Logos only", "Press") are not
 * used on this page, so `display` other than tiles stops the conversion.
 */
import { type Ctx, type LiquidProps, type Node, para, px, scheme, space } from './kit'

const text = (v: unknown) => (typeof v === 'string' ? v.trim() : '')

export function logoCarousel(p: LiquidProps, ctx: Ctx): Node {
  const { n } = ctx
  if (text(p.display) && p.display !== 'tiles')
    throw new Error(`convert: the Logo carousel's "${p.display}" display is not built`)
  const heading = text(p.heading)
  const line = () =>
    n(
      'BlocksGroup',
      { _name: 'Line', width: 'fill', mobileWidth: 'fill', height: 'fill', justify: 'center' },
      [n('BlocksDivider')],
    )
  const tiles = (p.blocks ?? []).map(({ settings: s }) => {
    const own = s.image as { url?: string; alt?: string } | undefined
    return n('KitBrandTile', {
      collection: text(s.collection),
      image: { url: own?.url ?? '', alt: own?.alt ?? '' },
      name: text(s.label),
      link: text(s.link),
    })
  })
  return n(
    'KitSection',
    {
      scheme: scheme(p),
      direction: 'column',
      gap: 32,
      contentWidth: 'wide',
      paddingTop: space(p.padding_top, 48),
      paddingBottom: space(p.padding_bottom, 48),
    },
    [
      ...(heading
        ? [
            n(
              'BlocksGroup',
              {
                _name: 'Label',
                direction: 'row',
                align: 'center',
                gap: 16,
                stackOnPhone: false,
              },
              [
                line(),
                n('BlocksGroup', { _name: 'Words', keepWidth: true }, [
                  n('BlocksText', { body: para(heading), look: 'small', tone: 'faint' }),
                ]),
                line(),
              ],
            ),
          ]
        : []),
      n(
        'KitMarquee',
        {
          speed: px(p.scroll_speed, 40),
          pauseOnHover: p.pause_on_hover !== false,
          gap: 48,
          softEdges: true,
          followScroll: p.scroll_reactive !== false,
        },
        tiles,
      ),
    ],
  )
}
