/**
 * Notes series, "Mouse Notes" (`sections/notes-series.liquid`): the blog's posts that carry the
 * series tag, in reading order (the number in their `notes-NN` tag), each a card with its series
 * and number, title, the start of its excerpt and "Read".
 *
 * Sizes from `section-notes-series.css`: 32 px under the heading row, four cards across, 16 px
 * apart, at least 220 px tall; on a phone a row to swipe.
 */
import { type Ctx, type LiquidProps, type Node, para, px, scheme } from './kit'

const text = (v: unknown) => (typeof v === 'string' ? v.trim() : '')

export function notesSeries(p: LiquidProps, ctx: Ctx): Node {
  const { n, t } = ctx
  const blog = text(p.blog)
  const eyebrow = text(p.eyebrow)
  const heading = text(p.heading)
  const words = text(p.text)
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
        {
          _name: 'Heading and button',
          direction: 'row',
          align: 'end',
          justify: 'space-between',
          gap: 24,
        },
        [
          n('BlocksGroup', { _name: 'Words', gap: 12, width: 'fill', mobileWidth: 'fill' }, [
            ...(eyebrow ? [n('BlocksText', { body: para(eyebrow), look: 'eyebrow' })] : []),
            ...(heading ? [n('BlocksHeading', { text: heading, size: 'h2' })] : []),
            ...(words ? [n('BlocksText', { body: para(words), look: 'lead' })] : []),
          ]),
          ...(p.show_view_all !== false
            ? [
                n('BlocksButton', {
                  label: t('sections.notes_series.view_all') || 'All notes',
                  href: `/blogs/${blog}`,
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
        'KitPosts',
        {
          blog,
          tag: text(p.series_tag) || 'series-mouse',
          order: 'number',
          numberTag: 'notes-',
          limit: px(p.limit, 8),
          columns: 4,
          gap: 16,
        },
        [
          n('KitPostCard', {}, [
            n('KitPostText', { shows: 'label', words: text(p.series_label) }),
            n('KitPostText', { shows: 'title' }),
            n('KitPostText', { shows: 'excerpt', letters: 96 }),
            n('KitPostText', { shows: 'more', words: t('sections.notes_series.read') || 'Read' }),
          ]),
        ],
      ),
    ],
  )
}
