/**
 * Community invite, "Join the Waimers Discord" (`sections/discord-cta.liquid`): a picture under a
 * wash of the page's colour with stars rising over it, then a mark, the words, a strip of perks and
 * the button. No member count and no Discord API: the theme has neither.
 *
 * Sizes from `section-discord-cta.css`: 80 px above and below (64 on a phone), 12 px between the
 * lines, 52 px around the perks, perks up to 1040 px wide, 32 px apart (24 on a phone). The button
 * opens the theme's own profile address when it has none typed, as in the theme. The theme's purple
 * glow stands in only where there is no picture, so the conversion stops there.
 */
import { type Ctx, type LiquidProps, type Node, para, px, scheme } from './kit'

const text = (v: unknown) => (typeof v === 'string' ? v.trim() : '')
/** The theme's icon names in the Blocks icon set. */
const ICONS: Record<string, string> = {
  stock: 'storeFilled',
  star: 'starFilled',
  edit: 'pencil',
  guaranteed: 'verified',
}

function perk({ n }: Ctx, s: Record<string, unknown>, accent: string): Node {
  const title = text(s.title)
  const words = text(s.text)
  return n('BlocksGroup', { _name: title || 'Perk', gap: 0 }, [
    n('BlocksDivider', {}),
    n(
      'BlocksGroup',
      { gap: 8, align: 'start', padding: { top: 16, bottom: 0, left: 0, right: 0 } },
      [
        n('BlocksIcon', {
          icon: ICONS[text(s.icon)] ?? 'check',
          size: 'small',
          label: '',
          colours: { text: accent },
        }),
        ...(title ? [n('BlocksText', { body: para(title), look: 'label', tone: 'full' })] : []),
        ...(words ? [n('BlocksText', { body: para(words), look: 'compact' })] : []),
      ],
    ),
  ])
}

export function discordCta(p: LiquidProps, ctx: Ctx): Node {
  const { n, setting } = ctx
  const platform = text(p.platform)
  const picture = p.background_image as { url?: string; alt?: string } | undefined
  if (platform !== 'discord') throw new Error('convert: only the Discord invite is built')
  if (!picture?.url) throw new Error('convert: the Community invite needs its picture')
  const href = text(p.button_url) || text(setting('social_discord'))
  const label = text(p.button_label)
  const accent = ctx.colours(scheme(p)).button ?? ''
  const line = (v: unknown, props: Record<string, unknown>) =>
    text(v) ? [n('BlocksText', { body: para(text(v)), ...props })] : []
  return n(
    'KitSection',
    {
      scheme: scheme(p),
      crest: true,
      stars: true,
      backdrop: { url: picture.url, alt: '' },
      wash: px(p.overlay_opacity, 50),
      washTone: 'page',
      direction: 'column',
      align: 'center',
      contentWidth: 'wide',
      paddingTop: 0,
      paddingBottom: 0,
    },
    [
      n(
        'BlocksGroup',
        {
          _name: 'Invite',
          gap: 52,
          align: 'center',
          width: 'fill',
          mobileWidth: 'fill',
          phoneCenter: true,
          padding: { top: 80, bottom: 80, left: 0, right: 0 },
          phonePadding: 64,
        },
        [
          n('BlocksGroup', { _name: 'Words', gap: 12, align: 'center', phoneCenter: true }, [
            n('BlocksGroup', { _name: 'Mark', padding: { top: 0, bottom: 8, left: 0, right: 0 } }, [
              n('BlocksIcon', { icon: 'discord', label: '', plate: true, dot: true }),
            ]),
            ...line(p.eyebrow, { look: 'overline', tone: 'tint', alignment: 'center' }),
            ...(text(p.heading)
              ? [
                  n('BlocksGroup', { _name: 'Heading', maxWidth: 336 }, [
                    n('BlocksHeading', {
                      text: text(p.heading),
                      size: 'h2',
                      alignment: 'center',
                    }),
                  ]),
                ]
              : []),
            ...line(p.text, { look: 'lead', alignment: 'center' }),
          ]),
          n('BlocksGroup', { _name: 'Perks', maxWidth: 1040, mobileWidth: 'fill' }, [
            n(
              'BlocksGrid',
              { columns: 4, phoneColumns: '1', gap: 32, phoneGap: 24 },
              (p.blocks ?? []).map((b) => perk(ctx, b.settings, accent)),
            ),
          ]),
          n('BlocksGroup', { _name: 'Join', gap: 12, align: 'center', mobileWidth: 'fill' }, [
            ...(href && label
              ? [
                  n('BlocksButton', {
                    label,
                    href,
                    variant: 'default',
                    size: 'large',
                    caps: true,
                    phoneFull: true,
                    glow: true,
                    newTab: true,
                  }),
                ]
              : []),
            ...line(p.footnote, { look: 'small', alignment: 'center' }),
          ]),
        ],
      ),
    ],
  )
}
