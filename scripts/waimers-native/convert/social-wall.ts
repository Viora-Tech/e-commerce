/**
 * Social wall, "From the community" (`sections/social-wall.liquid`): the heading beside the store's
 * profiles, over the posts the merchant picked, drifting past. Nothing is read from Instagram: each
 * post is a still, a caption and a link, as the theme saved them.
 *
 * Sizes from `section-social-wall.css`: 32 px under the heading row, posts 9:16 and 200 to 280 px
 * wide (62 % of a phone), 16 px apart. This page's wall is the moving row with one network's posts;
 * the theme's grid, its arrows and its network tabs are not built, so the conversion stops on them.
 */
import { type Ctx, type LiquidProps, type Node, para, px, scheme, space, title } from './kit'

const text = (v: unknown) => (typeof v === 'string' ? v.trim() : '')
const NETWORK: Record<string, string> = { instagram: 'instagram', x: 'twitter', youtube: 'youtube' }

export function socialWall(p: LiquidProps, ctx: Ctx): Node {
  const { n, setting, asset } = ctx
  const heading = text(p.heading)
  const words = text(p.subheading)
  const posts = (p.blocks ?? []).map((b) => b.settings)
  const networks = new Set(posts.map((s) => text(s.platform) || 'instagram'))
  if (p.layout !== 'carousel' || p.autoscroll !== true)
    throw new Error('convert: only the moving row of the Social wall is built')
  if (p.show_tabs === true && networks.size > 1)
    throw new Error('convert: the network tabs of the Social wall are not built')
  const links = (['instagram', 'twitter', 'youtube'] as const).flatMap((platform) => {
    const url = text(setting(`social_${platform}`))
    return url ? [{ platform, url }] : []
  })
  return n(
    'KitSection',
    {
      scheme: scheme(p),
      direction: 'column',
      gap: 32,
      contentWidth: 'wide',
      paddingTop: space(p.padding_top, 64),
      // The theme's row carries 8 px of its own under the posts.
      paddingBottom: space(p.padding_bottom, 64) + 8,
    },
    [
      n(
        'BlocksGroup',
        {
          _name: 'Heading and profiles',
          direction: 'row',
          align: 'end',
          justify: 'space-between',
          gap: 16,
        },
        [
          n('BlocksGroup', { _name: 'Words', gap: 8, width: 'fill', mobileWidth: 'fill' }, [
            ...(heading ? [title(ctx, heading)] : []),
            ...(words ? [n('BlocksText', { body: para(words), look: 'lead' })] : []),
          ]),
          // In its own group so the row starts at the left once a phone stacks them.
          ...(links.length
            ? [
                n('BlocksGroup', { _name: 'Profiles', mobileWidth: 'fill' }, [
                  n('BlocksSocialIcons', { links, circles: true, square: true }),
                ]),
              ]
            : []),
        ],
      ),
      n(
        'KitMarquee',
        { speed: px(p.scroll_speed, 45), pauseOnHover: true, gap: 16, followScroll: true },
        posts.map((s) => {
          const own = s.image as { url?: string; alt?: string } | undefined
          const still = text(s.image_asset)
          return n('KitSocialPost', {
            network: NETWORK[text(s.platform)] ?? 'instagram',
            image: { url: own?.url || (still ? asset(still) : ''), alt: own?.alt ?? '' },
            caption: text(s.caption),
            link: text(s.link) || text(s.url),
            lift: true,
          })
        }),
      ),
    ],
  )
}
