/**
 * Brand story (`sections/brand-lab.liquid`): a dark band with a few words and a button beside a
 * grid of brands, each a link with its logo, name and one line. Hairlines part the brands, and
 * pointing at one softens the rest.
 *
 * Sizes from `section-brand-lab.css`: 80 px above and below (64 on a phone), words 320 px wide
 * and 48 px from the grid, 24 px inside each brand, logos 28 px tall. On a phone the brands stand
 * two across, with lines between the rows alone.
 */
import {
  button,
  type Ctx,
  insetPanel,
  kicker,
  type LiquidProps,
  type Node,
  para,
  title,
} from './kit'

const text = (v: unknown) => (typeof v === 'string' ? v.trim() : '')
const PADDING = { top: 24, bottom: 24, left: 24, right: 24 }

function brand({ n }: Ctx, s: Record<string, unknown>): Node | null {
  const name = text(s.brand_name)
  if (!name) return null
  const logo = s.logo as { url?: string; alt?: string } | undefined
  return n(
    'BlocksGroup',
    {
      _name: name,
      link: text(s.link),
      gap: 8,
      padding: PADDING,
      phonePadding: 16,
      phoneSidePadding: 0,
      align: 'start',
    },
    [
      ...(logo?.url
        ? [
            n('BlocksImage', {
              image: { url: logo.url, alt: logo.alt || name },
              height: 28,
              quiet: true,
              width: 'fit',
            }),
          ]
        : []),
      n('BlocksHeading', { text: name, size: 'h4', level: 'h3', look: 'cardName' }),
      ...(text(s.description)
        ? [n('BlocksText', { body: para(text(s.description)), look: 'compact' })]
        : []),
    ],
  )
}

export function brandLab(p: LiquidProps, ctx: Ctx): Node {
  const { n } = ctx
  const heading = text(p.heading)
  const eyebrow = text(p.eyebrow)
  const intro = text(p.intro)
  const label = text(p.cta_label)
  const link = text(p.cta_link)
  const brands = (p.blocks ?? []).map((b) => brand(ctx, b.settings)).filter((x): x is Node => !!x)
  return n(
    'KitSection',
    {
      direction: 'column',
      contentWidth: 'full',
      paddingTop: 0,
      paddingBottom: 0,
    },
    [
      insetPanel(
        ctx,
        {
          _name: 'Words and brands',
          direction: 'row',
          align: 'center',
          gap: 48,
          phoneGap: 40,
          padding: { top: 72, bottom: 72, left: 43, right: 43 },
          phonePadding: 32,
          phoneSidePadding: 16,
          // Dark whatever the page is, as live.
          colours: { background: '#111113', text: '#FAFAFA', border: '#FFFFFF14' },
        },
        [
          n(
            'BlocksGroup',
            {
              _name: 'Words',
              gap: 16,
              align: 'start',
              maxWidth: 320,
              phoneWide: true,
              keepWidth: true,
              mobileWidth: 'fill',
            },
            [
              ...(heading && eyebrow ? [kicker(ctx, eyebrow)] : []),
              ...(heading ? [title(ctx, heading)] : []),
              ...(intro ? [n('BlocksText', { body: intro, look: 'reading' })] : []),
              ...(label && link
                ? [
                    button(ctx, 'clear', {
                      label,
                      href: link,
                    }),
                  ]
                : []),
            ],
          ),
          n('BlocksGroup', { _name: 'Brands', width: 'fill', mobileWidth: 'fill' }, [
            n(
              'BlocksGrid',
              { columns: 4, phoneColumns: '2', gap: 0, phoneGap: 16, lines: true, dimOthers: true },
              brands,
            ),
          ]),
        ],
      ),
    ],
  )
}
