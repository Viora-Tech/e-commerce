/**
 * Featured release (`sections/latest-drop.liquid`): one product as the page's centrepiece, its big
 * picture beside the name, price, words, facts, a countdown and the way to it. A Product block
 * holds it all, so, as in the theme, nothing shows until a product is chosen there.
 *
 * Sizes from `section-latest-drop.css`: 80 px above and below inside the section's own padding, the
 * picture 58 % of the row, 48 px between the two halves, 16 px between the rows of the right one.
 */
import { type Ctx, kicker, type LiquidProps, type Node, para, safeText, scheme, space } from './kit'

const text = (v: unknown) => (typeof v === 'string' ? v.trim() : '')

/** A fact in its own thin box: what it is, small, over its value. */
function spec({ n }: Ctx, s: Record<string, unknown>): Node | null {
  const label = text(s.label)
  const value = text(s.value)
  if (!label && !value) return null
  return n(
    'BlocksGroup',
    {
      _name: label || 'Fact',
      gap: 2,
      padding: { top: 8, bottom: 8, left: 16, right: 16 },
      surface: 'card',
    },
    [
      ...(label ? [n('BlocksText', { body: para(label), look: 'small' })] : []),
      ...(value ? [n('BlocksText', { body: para(value), tone: 'full' })] : []),
    ],
  )
}

export function latestDrop(p: LiquidProps, ctx: Ctx): Node {
  const { n } = ctx
  const over = text(p.kicker)
  const blurb = text(p.blurb)
  const deadline = text(p.deadline)
  const cta = text(p.cta_label)
  const more = text(p.secondary_label)
  const moreLink = text(p.secondary_link)
  const specs = (p.blocks ?? []).map((b) => spec(ctx, b.settings)).filter((x): x is Node => !!x)
  const details = [
    ...(over ? [kicker(ctx, over)] : []),
    n('BlocksProductTitle', { size: 'heading', level: 'h2' }),
    n('BlocksProductPrice', { showSaving: false, showTaxNote: false, plain: true }),
    ...(blurb ? [n('BlocksText', { body: blurb, look: 'reading' })] : []),
    ...(specs.length
      ? [
          n(
            'BlocksGroup',
            { _name: 'Facts', direction: 'row', wrap: true, gap: 12, stackOnPhone: false },
            specs,
          ),
        ]
      : []),
    ...(deadline
      ? [n('KitCountdown', { mode: 'deadline', deadline, look: 'tiles', before: '{time}' })]
      : []),
    n(
      'BlocksGroup',
      {
        _name: 'Buttons',
        direction: 'row',
        align: 'center',
        wrap: true,
        gap: 24,
        stackOnPhone: false,
        padding: { top: 8, bottom: 0, left: 0, right: 0 },
      },
      [
        ...(cta
          ? [
              n('KitProductLink', {
                label: cta,
                variant: 'raised',
                phoneFull: true,
              }),
            ]
          : []),
        ...(more && moreLink
          ? [
              n('BlocksText', {
                body: `<p><a href="${moreLink.replace(/"/g, '&quot;')}">${safeText(more)}</a></p>`,
              }),
            ]
          : []),
      ],
    ),
  ]
  return n(
    'KitSection',
    {
      scheme: scheme(p),
      direction: 'column',
      contentWidth: 'wide',
      paddingTop: space(p.padding_top),
      paddingBottom: space(p.padding_bottom),
    },
    [
      n('KitProduct', { productHandle: text(p.product) }, [
        n(
          'BlocksGroup',
          {
            _name: 'Product',
            direction: 'row',
            align: 'center',
            gap: 48,
            phoneGap: 32,
            phonePadding: 64,
            padding: { top: 80, bottom: 80, left: 0, right: 0 },
          },
          [
            n('BlocksGroup', { _name: 'Picture', width: 'fill', mobileWidth: 'fill' }, [
              n('KitProductPicture', { ratio: 'square', ground: true, second: true }),
            ]),
            n(
              'BlocksGroup',
              { _name: 'Details', width: 'fill', mobileWidth: 'fill', maxWidth: 520, gap: 16 },
              details,
            ),
          ],
        ),
      ]),
    ],
  )
}
