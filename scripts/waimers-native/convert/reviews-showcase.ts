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
import { button, type Ctx, kicker, type LiquidProps, type Node, scheme, space } from './kit'

const text = (v: unknown) => (typeof v === 'string' ? v.trim() : '')
const num = (v: unknown, fallback: number) => (typeof v === 'number' ? v : fallback)
/** The wall's part of the 1440 px page box beside the photos. */
const WALL_WIDTH = 636
/** The score in its largest size, the number and the stars as two blocks side by side. */
const SCORE = { source: 'store', size: 'huge', alignment: 'left' }

export function reviewsShowcase(p: LiquidProps, ctx: Ctx): Node {
  const { n } = ctx
  const eyebrow = text(p.eyebrow)
  const all = { label: text(p.all_label), href: text(p.all_link) }
  const write = text(p.write_label)
  const photos = p.show_photos !== false
  const actions = [
    ...(all.label && all.href
      ? [
          button(ctx, 'quiet', {
            ...all,
          }),
        ]
      : []),
    ...(write
      ? [
          n('KitReviewWrite', {
            label: write,
            placeholder: 'Type the product name, e.g. Pulsar X2',
            variant: 'raised',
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
    raised: true,
  })
  return n(
    'KitSection',
    {
      scheme: scheme(p),
      direction: 'column',
      contentWidth: 'wide',
      paddingTop: space(p.padding_top, 64),
      paddingBottom: space(p.padding_bottom, 64),
      needsReviews: true,
    },
    [
      n('BlocksGroup', { _name: 'Reviews', gap: 40, phoneGap: 32 }, [
        n('BlocksGroup', { _name: 'Heading', gap: 8, mobileWidth: 'fill' }, [
          ...(eyebrow ? [kicker(ctx, eyebrow)] : []),
          n(
            'BlocksGroup',
            {
              _name: 'Score and buttons',
              direction: 'row',
              align: 'end',
              gap: 40,
              phoneGap: 8,
              mobileWidth: 'fill',
            },
            [
              n(
                'BlocksGroup',
                {
                  _name: 'Score',
                  direction: 'row',
                  align: 'end',
                  gap: 40,
                  phoneGap: 16,
                  stackOnPhone: false,
                  width: 'fill',
                  mobileWidth: 'fill',
                },
                [
                  n('KitRating', { ...SCORE, part: 'number' }),
                  n('BlocksGroup', { _name: 'Stars and reviewers', gap: 8 }, [
                    n('KitRating', {
                      ...SCORE,
                      part: 'stars',
                      countText: text(p.heading) || 'From [count] reviews',
                    }),
                    n('BlocksGroup', { _name: 'Reviewers', showOn: 'tabletUp' }, [
                      n('KitReviewers', { limit: 6, alignment: 'left' }),
                    ]),
                  ]),
                ],
              ),
              n('BlocksGroup', { _name: 'Reviewers on a phone', showOn: 'phone' }, [
                n('KitReviewers', { limit: 6, alignment: 'left' }),
              ]),
              ...(actions.length
                ? [
                    n(
                      'BlocksGroup',
                      {
                        _name: 'Buttons',
                        direction: 'row',
                        justify: 'end',
                        gap: 12,
                        keepWidth: true,
                        mobileWidth: 'fill',
                      },
                      actions,
                    ),
                  ]
                : []),
            ],
          ),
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
                  n('KitReviewPhotos', { limit: 10, seconds: 8, raised: true }),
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
