/**
 * Reviews showcase (`sections/reviews-showcase.liquid`): the store's score, its latest reviewers
 * and two buttons over customers' photos in a browser window and a moving wall of review cards.
 *
 * Every review, number and photo comes from the Reviews app when the page is drawn; the tree only
 * holds words and limits. Like the theme, the section is not drawn while there are no reviews.
 *
 * Left out: the "verified buyers" total and the product picture on a card, which the app does not
 * hand to blocks.
 *
 * Sizes from `section-reviews-showcase.css`: 40 px under the heading (32 on a phone), 48 px between
 * the photos (1.05 parts) and the wall (1 part).
 */
import { type Ctx, type LiquidProps, type Node, px, scheme } from './kit'

const text = (v: unknown) => (typeof v === 'string' ? v.trim() : '')
const num = (v: unknown, fallback: number) => (typeof v === 'number' ? v : fallback)
/** The wall's part of the 1440 px page box beside the photos. */
const WALL_WIDTH = 636

export function reviewsShowcase(p: LiquidProps, ctx: Ctx): Node {
  const { n } = ctx
  const eyebrow = text(p.eyebrow)
  const all = { label: text(p.all_label), href: text(p.all_link) }
  const write = text(p.write_label)
  const photos = p.show_photos !== false
  const actions = [
    ...(all.label && all.href
      ? [
          n('BlocksButton', {
            ...all,
            variant: 'line',
            size: 'large',
            caps: true,
            phoneFull: true,
          }),
        ]
      : []),
    ...(write
      ? [
          n('KitReviewWrite', {
            label: write,
            placeholder: 'Type the product name, e.g. Pulsar X2',
            variant: 'dark',
            caps: true,
            phoneFull: true,
          }),
        ]
      : []),
  ]
  const wall = n('KitReviewCards', {
    limit: num(p.max_reviews, 16),
    minRating: num(p.min_rating, 4),
    layout: 'wall',
    speed: num(p.speed, 70),
    showProduct: p.show_product !== false,
    showPhoto: true,
  })
  return n(
    'KitSection',
    {
      scheme: scheme(p),
      direction: 'column',
      contentWidth: 'wide',
      paddingTop: px(p.padding_top, 64),
      paddingBottom: px(p.padding_bottom, 64),
      needsReviews: true,
    },
    [
      n('BlocksGroup', { _name: 'Reviews', gap: 40, phoneGap: 32 }, [
        n('BlocksGroup', { _name: 'Heading', align: 'center', gap: 16 }, [
          ...(eyebrow ? [n('BlocksBadge', { text: eyebrow, variant: 'pill' })] : []),
          n('KitRating', {
            source: 'store',
            size: 'huge',
            alignment: 'center',
            countText: text(p.heading) || 'From [count] reviews',
          }),
          n('KitReviewers', { limit: 6 }),
          ...(actions.length
            ? [
                n(
                  'BlocksGroup',
                  {
                    _name: 'Buttons',
                    direction: 'row',
                    justify: 'center',
                    gap: 12,
                    mobileWidth: 'fill',
                    padding: { top: 8, bottom: 0, left: 0, right: 0 },
                  },
                  actions,
                ),
              ]
            : []),
        ]),
        photos
          ? n(
              'BlocksGroup',
              {
                _name: 'Photos and wall',
                direction: 'row',
                align: 'center',
                gap: 48,
                phoneGap: 32,
              },
              [
                n('BlocksGroup', { _name: 'Photos', width: 'fill', mobileWidth: 'fill' }, [
                  n('KitReviewPhotos', { limit: 10 }),
                ]),
                n(
                  'BlocksGroup',
                  { _name: 'Wall', width: 'fill', mobileWidth: 'fill', maxWidth: WALL_WIDTH },
                  [wall],
                ),
              ],
            )
          : wall,
      ]),
    ],
  )
}
