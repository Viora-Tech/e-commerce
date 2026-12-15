/**
 * Drops teaser, "Next drops" (`sections/drops-teaser.liquid`): the next arrivals as cards, each a
 * Group of month, name, line, status label and link, under a heading row with the roadmap button.
 *
 * The theme draws these cards from the Roadmap entries ticked "Show on home page" when there are
 * any, and from the section's own cards when there are none. The Blocks tree has the section's own
 * cards only: no block repeats a store's own entries yet.
 *
 * Sizes from `section-drops-teaser.css`: cards 16 px apart, 24 by 32 px inside, 8 px between rows.
 */
import { type Ctx, type LiquidProps, type Node, para, px, scheme } from './kit'

const text = (v: unknown) => (typeof v === 'string' ? v.trim() : '')

/** The theme's statuses as the Badge's looks; anything else is "Coming". */
const STATUS: Record<string, string> = { shipping: 'success', preorder: 'accent' }

function card({ n, t }: Ctx, s: Record<string, unknown>, first: boolean): Node {
  const title = text(s.title)
  const status = text(s.status) in STATUS ? text(s.status) : 'coming'
  const link = text(s.link)
  const label = text(s.link_label)
  return n(
    'BlocksGroup',
    {
      _name: title || 'Drop',
      gap: 8,
      justify: 'between',
      height: 'fill',
      padding: { top: 24, bottom: 24, left: 32, right: 32 },
      borderStyle: 'solid',
      borderWidth: 1,
      stripe: true,
      // The theme's light on the next drop, the first card.
      beam: first,
    },
    [
      n('BlocksGroup', { _name: 'Words', gap: 8 }, [
        ...(text(s.period)
          ? [n('BlocksText', { body: para(text(s.period)), look: 'caption' })]
          : []),
        ...(title ? [n('BlocksHeading', { text: title, size: 'h4' })] : []),
        ...(text(s.text) ? [n('BlocksText', { body: para(text(s.text)), look: 'compact' })] : []),
      ]),
      n(
        'BlocksGroup',
        {
          _name: 'Status and link',
          direction: 'row',
          align: 'center',
          justify: 'between',
          gap: 12,
          stackOnPhone: false,
          padding: { top: 12, bottom: 0, left: 0, right: 0 },
        },
        [
          n('BlocksBadge', {
            text: t(`sections.drops_teaser.status_${status}`) || 'Coming',
            variant: STATUS[status] ?? 'neutral',
          }),
          ...(link && label
            ? [
                n('BlocksGroup', { _name: 'Link', link }, [
                  n('BlocksText', {
                    body: para(`${label} →`)
                      .replace('<p>', '<p><strong>')
                      .replace('</p>', '</strong></p>'),
                    tone: 'full',
                    look: 'compact',
                  }),
                ]),
              ]
            : []),
        ],
      ),
    ],
  )
}

export function dropsTeaser(p: LiquidProps, ctx: Ctx): Node {
  const { n } = ctx
  const eyebrow = text(p.eyebrow)
  const heading = text(p.heading)
  const link = text(p.roadmap_link)
  return n(
    'KitSection',
    {
      scheme: scheme(p),
      direction: 'column',
      gap: 32,
      contentWidth: 'wide',
      paddingTop: px(p.padding_top, 64),
      paddingBottom: px(p.padding_bottom, 64),
    },
    [
      n(
        'BlocksGroup',
        { _name: 'Heading', direction: 'row', align: 'end', justify: 'between', gap: 24 },
        [
          n('BlocksGroup', { _name: 'Title', gap: 8, mobileWidth: 'fill' }, [
            ...(eyebrow
              ? [n('BlocksText', { body: para(eyebrow), look: 'eyebrow', tone: 'accent' })]
              : []),
            ...(heading ? [n('BlocksHeading', { text: heading, size: 'h2' })] : []),
          ]),
          ...(link
            ? [
                n('BlocksButton', {
                  label: text(p.roadmap_label) || 'Full roadmap',
                  href: link,
                  variant: 'line',
                  size: 'large',
                  caps: true,
                  phoneFull: true,
                }),
              ]
            : []),
        ],
      ),
      n(
        'BlocksGrid',
        { _name: 'Drops', columns: 4, phoneColumns: '1', gap: 16 },
        (p.blocks ?? []).map((b, i) => card(ctx, b.settings, i === 0)),
      ),
    ],
  )
}
