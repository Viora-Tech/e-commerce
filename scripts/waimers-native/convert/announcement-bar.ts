/**
 * Announcement bar (`sections/announcement-bar.liquid`): the store's social profiles pinned at the
 * left of a computer, and the messages scrolling past beside them with a star between.
 *
 * Sizes from `section-announcement.css`: 36 px tall, 16 px icons, 40 px around each star. The
 * bar's colour goes on behind the header's round corners, as the theme's own does.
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
  const line = n('BlocksText', { body: `<p>${safeText(body)}</p>`, look: 'ticker', tone: 'full' })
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
      underlap: true,
      direction: 'row',
      stackOnPhone: false,
      align: 'center',
      gap: 0,
      contentWidth: 'full',
      paddingTop: 9,
      paddingBottom: 9,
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
                padding: { top: 0, bottom: 0, left: 24, right: 24 },
              },
              [n('BlocksSocialIcons', { links, size: 'small' })],
            ),
          ]
        : []),
      n('BlocksGroup', { _name: 'Messages', width: 'fill', mobileWidth: 'fill' }, [
        n(
          'KitMarquee',
          { speed: px(p.marquee_speed, 35), gap: 40, separator: 'star', pauseOnHover: true },
          (p.blocks ?? []).flatMap((b) => message(ctx, b.settings)),
        ),
      ]),
    ],
  )
}
