/**
 * Unboxing reveal, "Straight out of the box" (`sections/drop-reveal.liquid`): on a computer the
 * page stops on a gift box that opens as you scroll and lets its products fly into a row; on a
 * phone the same words, products and button, plain. The products are one Product grid (a row of the
 * collection's first ones), so one card designs them all.
 *
 * Sizes from `section-drop-reveal.css`: 64 px above and below, 32 px between the words, the
 * products and the button; cards 180 to 320 px wide, 24 px apart.
 */
import { type Ctx, type LiquidProps, type Node, para, px, scheme } from './kit'

const text = (v: unknown) => (typeof v === 'string' ? v.trim() : '')

export function dropReveal(p: LiquidProps, ctx: Ctx): Node {
  const { n, setting } = ctx
  const heading = text(p.heading)
  const words = text(p.subheading)
  const collection = text(p.collection)
  const label = text(p.cta_label)
  const logo = setting('logo') as string | { url?: string } | undefined
  return n(
    'KitSection',
    {
      scheme: scheme(p),
      direction: 'column',
      contentWidth: 'wide',
      paddingTop: 0,
      paddingBottom: 0,
    },
    [
      n('KitUnbox', { length: 2.2 }, [
        n('BlocksGroup', { _name: 'Words', gap: 12, maxWidth: 720 }, [
          ...(heading ? [n('BlocksHeading', { text: heading, size: 'h2', big: true })] : []),
          ...(words ? [n('BlocksText', { body: para(words), look: 'lead' })] : []),
        ]),
        n(
          'KitUnboxBox',
          {
            mark: { url: (typeof logo === 'string' ? logo : logo?.url) ?? '', alt: '' },
            ribbon: p.show_ribbon === true,
            tag: p.show_ribbon === true ? text(p.ribbon_label) : '',
          },
          [
            n(
              'BlocksProductGrid',
              {
                collectionHandle: collection,
                limit: Math.max(4, Math.min(8, px(p.product_count, 6))),
                layout: 'row',
                gap: 24,
              },
              [
                n('BlocksProductCard', { gap: 12 }, [
                  n('BlocksCardImage', { hover: 'none', outline: true }),
                  n('BlocksGroup', { _name: 'Title and price', gap: 4 }, [
                    n('BlocksCardTitle', { size: 'small', font: 'heading' }),
                    n('BlocksCardPrice', {
                      saving: true,
                      roomy: true,
                      showFrom: false,
                      font: 'heading',
                    }),
                  ]),
                ]),
              ],
            ),
          ],
        ),
        ...(label
          ? [
              n('BlocksButton', {
                label,
                href: text(p.cta_link) || `/collections/${collection}`,
                variant: 'dark',
                size: 'large',
                caps: true,
                phoneFull: true,
              }),
            ]
          : []),
      ]),
    ],
  )
}
