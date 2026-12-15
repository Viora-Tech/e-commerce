/**
 * Product orbit, "Find your perfect match" (`sections/perfect-match.liquid`): six products going
 * slowly round a heading with one changing word and a button.
 *
 * The theme takes one product from each of its categories and fills up to six from every product,
 * another one with each visit. Here each place is an Orbit product block that shows another one
 * each day, so the page can be kept ready for the next shopper.
 *
 * Sizes from `section-perfect-match.css`: 80 px above and below (64 on a phone) inside the
 * section's own padding, 32 px between the heading and the button.
 */
import { type Ctx, type LiquidProps, type Node, px, scheme } from './kit'

const PLACES = 6
const text = (v: unknown) => (typeof v === 'string' ? v.trim() : '')

export function perfectMatch(p: LiquidProps, ctx: Ctx): Node {
  const { n } = ctx
  const blocks = p.blocks ?? []
  const of = (type: string, key: string) =>
    blocks
      .filter((b) => b.type === type)
      .map((b) => text(b.settings[key]))
      .filter(Boolean)
  const chosen = of('slot', 'product')
  const pool = text(p.collection) || 'all'
  const places = [
    ...chosen.map((productHandle) => ({ productHandle, collection: pool })),
    ...of('category', 'collection').map((collection) => ({ productHandle: '', collection })),
    ...Array.from({ length: PLACES }, () => ({ productHandle: '', collection: pool })),
  ].slice(0, PLACES)
  const heading = text(p.heading)
  const cta = text(p.cta_label)
  return n(
    'KitSection',
    {
      scheme: scheme(p),
      direction: 'column',
      contentWidth: 'wide',
      paddingTop: px(p.padding_top),
      paddingBottom: px(p.padding_bottom),
    },
    [
      n(
        'BlocksGroup',
        {
          _name: 'Orbit',
          padding: { top: 80, bottom: 80, left: 0, right: 0 },
          phonePadding: 64,
        },
        [
          n('KitOrbit', { seconds: 60 }, [
            ...places.map((place) =>
              n('KitOrbitItem', {
                ...place,
                _name: place.productHandle || place.collection,
                picks: 'daily',
              }),
            ),
            n(
              'BlocksGroup',
              { _name: 'Middle', align: 'center', gap: 32, maxWidth: 420, mobileWidth: 'fill' },
              [
                ...(heading
                  ? [
                      n('BlocksGroup', { _name: 'Heading', mobileWidth: 'fill' }, [
                        n('KitHeadline', {
                          text: heading,
                          words: text(p.highlight_words),
                          size: 'big',
                        }),
                      ]),
                    ]
                  : []),
                ...(cta
                  ? [
                      n('BlocksButton', {
                        label: cta,
                        href: text(p.cta_link) || '/pages/find-your-match',
                        variant: 'dark',
                        size: 'large',
                        caps: true,
                        phoneFull: true,
                      }),
                    ]
                  : []),
              ],
            ),
          ]),
        ],
      ),
    ],
  )
}
