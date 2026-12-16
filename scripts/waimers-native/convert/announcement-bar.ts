/**
 * Announcement bar (`sections/announcement-bar.liquid`): the store's social profiles pinned at the
 * left of a computer, and the messages scrolling past beside them with a star between.
 *
 * Sizes from `revamp-styles.liquid`: 32 px tall, 16 px icons in 28 px squares, the words as typed,
 * 40 px around each star and a short fade at both ends of the moving line.
 */
import { type Ctx, type LiquidProps, type Node, px, safeText, scheme } from './kit'
import { socialLinks } from './social-links'

/** A one-paragraph rich text setting as plain words. */
const words = (v: unknown) =>
  (typeof v === 'string' ? v : '')
    .replace(/<[^>]+>/g, '')
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&')
    .trim()

function message({ n }: Ctx, s: Record<string, unknown>): Node[] {
  const body = words(s.text)
  const link = words(s.link)
  if (!body) return []
  const line = n('BlocksText', {
    body: `<p>${safeText(body)}</p>`,
    look: 'tickerPlain',
    tone: 'full',
  })
  return [
    n(
      'BlocksGroup',
      {
        _name: 'Message',
        direction: 'row',
        stackOnPhone: false,
        align: 'center',
        gap: 4,
        ...(link ? { link, hover: 'underline' } : {}),
      },
      link ? [line, n('BlocksIcon', { icon: 'chevronRight', size: 'tiny', label: '' })] : [line],
    ),
  ]
}

export function announcementBar(p: LiquidProps, ctx: Ctx): Node {
  const { n } = ctx
  if (p.display_mode !== 'marquee')
    throw new Error('convert: only the scrolling Announcement bar is built')
  const links = p.show_social === true ? socialLinks(ctx) : []
  return n(
    'KitSection',
    {
      scheme: scheme(p),
      gap: 0,
      contentWidth: 'full',
      paddingTop: 2,
      paddingBottom: 2,
    },
    [
      n(
        'BlocksGroup',
        {
          _name: 'Bar',
          direction: 'row',
          stackOnPhone: false,
          align: 'center',
          gap: 20,
          padding: { top: 0, bottom: 0, left: 43, right: 43 },
          phonePadding: 16,
        },
        [
          ...(links.length
            ? [
                n(
                  'BlocksGroup',
                  {
                    _name: 'Profiles',
                    showOn: 'computer',
                    keepWidth: true,
                    padding: { top: 0, bottom: 0, left: 0, right: 24 },
                  },
                  [n('BlocksSocialIcons', { links, size: 'bar' })],
                ),
              ]
            : []),
          n(
            'BlocksGroup',
            {
              _name: 'Messages',
              width: 'fill',
              mobileWidth: 'fill',
              padding: { top: 5, bottom: 5, left: 0, right: 0 },
            },
            [
              n(
                'KitMarquee',
                {
                  speed: px(p.marquee_speed, 35),
                  gap: 40,
                  separator: 'star',
                  pauseOnHover: true,
                  fadedEnds: true,
                },
                (p.blocks ?? []).flatMap((b) => message(ctx, b.settings)),
              ),
            ],
          ),
        ],
      ),
    ],
  )
}
