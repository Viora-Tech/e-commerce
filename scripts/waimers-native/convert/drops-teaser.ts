/**
 * Drops teaser, "Next drops" (`sections/drops-teaser.liquid`): the next arrivals as rows of one
 * panel, each a Group of month, name, line, status label and link, under a heading row with the
 * roadmap button.
 *
 * The theme draws these from the Roadmap entries ticked "Show on home page" when there are
 * any, and from the section's own cards when there are none. The Blocks tree has the section's own
 * cards only: no block repeats a store's own entries yet.
 *
 * Sizes from `section-drops-teaser.css`: and the live styles: 24 px inside each row (20 by 16
 * on a phone), the month 176 px wide and 32 px from the words.
 */
import {
  button,
  type Ctx,
  kicker,
  type LiquidProps,
  type Node,
  para,
  scheme,
  space,
  title,
} from './kit'

const text = (v: unknown) => (typeof v === 'string' ? v.trim() : '')

/** The theme's statuses as the Badge's looks; anything else is "Coming". */
const STATUS: Record<string, string> = { shipping: 'success', preorder: 'accent' }

function card({ n, t }: Ctx, s: Record<string, unknown>, last: boolean): Node {
  const title = text(s.title)
  const status = text(s.status) in STATUS ? text(s.status) : 'coming'
  const link = text(s.link)
  const label = text(s.link_label)
  return n(
    'BlocksGroup',
    {
      _name: title || 'Drop',
      direction: 'row',
      align: 'center',
      gap: 32,
      phoneGap: 4,
      mobileWidth: 'fill',
      // With the line under it, a row is as tall as live's.
      padding: { top: 24, bottom: last ? 24 : 23, left: 24, right: 24 },
      phonePadding: 20,
      phoneSidePadding: 16,
    },
    [
      n(
        'BlocksGroup',
        { _name: 'When', width: 'fill', maxWidth: 176, keepWidth: true, mobileWidth: 'fill' },
        text(s.period)
          ? [n('BlocksText', { body: para(text(s.period)), look: 'cardText', tone: 'faint' })]
          : [],
      ),
      n('BlocksGroup', { _name: 'Words', gap: 4, width: 'fill', mobileWidth: 'fill' }, [
        ...(title ? [n('BlocksHeading', { text: title, size: 'h3', look: 'cardName' })] : []),
        ...(text(s.text) ? [n('BlocksText', { body: para(text(s.text)), look: 'compact' })] : []),
      ]),
      n(
        'BlocksGroup',
        {
          _name: 'Status and link',
          direction: 'row',
          align: 'center',
          justify: 'between',
          gap: 16,
          stackOnPhone: false,
          keepWidth: true,
          mobileWidth: 'fill',
          padding: { top: 12, bottom: 0, left: 0, right: 0 },
          phonePadding: 20,
        },
        [
          n('BlocksBadge', {
            text: t(`sections.drops_teaser.status_${status}`) || 'Coming',
            variant: STATUS[status] ?? 'neutral',
          }),
          ...(link && label
            ? [
                // On a phone, as tall as a finger needs.
                n(
                  'BlocksGroup',
                  {
                    _name: 'Link',
                    link,
                    padding: { top: 1, bottom: 1, left: 0, right: 0 },
                    phonePadding: 11.5,
                  },
                  [
                    n('BlocksText', {
                      body: para(`${label} →`)
                        .replace('<p>', '<p><strong>')
                        .replace('</p>', '</strong></p>'),
                      tone: 'full',
                      look: 'compact',
                    }),
                  ],
                ),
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
  const drops = p.blocks ?? []
  return n(
    'KitSection',
    {
      scheme: scheme(p),
      direction: 'column',
      gap: 28,
      contentWidth: 'wide',
      paddingTop: space(p.padding_top, 64),
      paddingBottom: space(p.padding_bottom, 64),
    },
    [
      n(
        'BlocksGroup',
        { _name: 'Heading', direction: 'row', align: 'end', justify: 'between', gap: 24 },
        [
          n('BlocksGroup', { _name: 'Title', gap: 8, mobileWidth: 'fill' }, [
            ...(eyebrow ? [kicker(ctx, eyebrow)] : []),
            ...(heading ? [title(ctx, heading)] : []),
          ]),
          ...(link
            ? [
                button(ctx, 'quiet', {
                  label: text(p.roadmap_label) || 'Full roadmap',
                  href: link,
                }),
              ]
            : []),
        ],
      ),
      n(
        'BlocksGroup',
        { _name: 'Drops', surface: 'panel', gap: 0, mobileWidth: 'fill' },
        drops.flatMap((b, i) => {
          const last = i === drops.length - 1
          return [card(ctx, b.settings, last), ...(last ? [] : [n('BlocksDivider')])]
        }),
      ),
    ],
  )
}
