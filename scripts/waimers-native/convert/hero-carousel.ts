/**
 * Hero carousel (`sections/hero-carousel.liquid`): films edge to edge that fill the screen under
 * the header, one Slide block each, in a Carousel with its controls on the picture. A slide holds
 * the slide number, its words and buttons when it has any, and the product bar at the bottom: the
 * shared Product card with its picture, name and price in a row on a blurred strip.
 *
 * As live (`revamp-home.liquid`, `revamp-tweaks.liquid`): the film starts behind the floating
 * header, its arrows sit in the bottom right corner with the slide number beside them, the product
 * bar is in the other corner, and each slide stays 1.6 times its setting, at least 8 seconds.
 */
import { type Ctx, type LiquidProps, type Node, para, px } from './kit'

const text = (v: unknown) => (typeof v === 'string' ? v.trim() : '')
const url = (v: unknown) => text((v as { url?: unknown } | null | undefined)?.url)
const pad = (block: number, inline = block) => ({
  top: block,
  bottom: block,
  left: inline,
  right: inline,
})

type Settings = Record<string, unknown>

function productBar(ctx: Ctx, handle: string): Node {
  const { n, t } = ctx
  return n('BlocksProductCard', { _name: 'Product bar', productHandle: handle, gap: 0 }, [
    n(
      'BlocksGroup',
      {
        _name: 'Bar',
        direction: 'row',
        align: 'center',
        gap: 12,
        stackOnPhone: false,
        padding: pad(8),
        borderStyle: 'solid',
        borderWidth: 1,
        radius: '18',
        frosted: true,
        colours: { background: '#10101299', border: '#ffffff29' },
      },
      [
        n('BlocksCardImage', { hover: 'none', plate: true }),
        n(
          'BlocksGroup',
          {
            _name: 'Name and price',
            width: 'fill',
            mobileWidth: 'fill',
            height: 'fill',
            justify: 'center',
            gap: 2,
          },
          [
            n('BlocksCardTitle', { size: 'medium', lines: 'one', font: 'heading' }),
            n('BlocksCardPrice', { showCompare: false, showFrom: false, status: true }),
          ],
        ),
        n(
          'BlocksGroup',
          {
            _name: 'Shop',
            keepWidth: true,
            surface: 'button',
            direction: 'row',
            align: 'center',
            gap: 8,
            stackOnPhone: false,
            padding: pad(13, 16),
            phonePadding: 12,
          },
          [
            n('BlocksText', {
              body: para(t('sections.hero.bar_cta') || 'Shop'),
              look: 'label',
              tone: 'full',
            }),
            n('BlocksIcon', { icon: 'arrowRight', size: 'small', label: '' }),
          ],
        ),
      ],
    ),
  ])
}

/** The Diwali sale film: its words are in the video, so all of it shows, once, to its end. */
const SALE_SLIDE = 'video_slide_uzi1eg'

function slide(
  ctx: Ctx,
  p: LiquidProps,
  { id, type, settings: s }: { id: string; type: string; settings: Settings },
  first: boolean,
): Node {
  const { n } = ctx
  const heading = text(s.heading)
  const subheading = text(s.subheading)
  const meta = text(s.meta_label)
  const buttons = [1, 2].flatMap((i) => {
    const label = text(s[`cta${i}_label`])
    return label
      ? [
          n('BlocksButton', {
            label,
            href: text(s[`cta${i}_link`]),
            variant: i === 1 ? 'raised' : 'quiet',
          }),
        ]
      : []
  })
  const handle = s.show_product_chip !== false ? text(s.product) : ''
  const video =
    type === 'video_slide' ? (s.video as Record<string, unknown> | undefined) : undefined
  // The first slide's own poster is the one shoppers see; the others show their film's cover.
  const poster = first ? url(s.poster) || url(video?.poster) : url(video?.poster) || url(s.poster)
  return n(
    'BlocksSlide',
    {
      look: 'film',
      image: { url: poster || url(s.image), alt: '' },
      video: url(video) || text(s.video_url),
      mobileVideo: text(video?.mobileUrl),
      showPoster: !first || url(s.poster) !== '',
      ...(first ? {} : { posterLater: true }),
      ...(id === SALE_SLIDE ? { whole: true, toEnd: true } : {}),
      overlay: px(p.scrim_opacity, 45),
      align: text(s.text_position) || 'left',
      pinLast: handle !== '',
      // The theme gives a first slide with no words the store's name as the page's heading.
      hiddenTitle: first && !heading ? 'Waimers' : '',
    },
    [
      ...(p.show_slide_counter !== false ? [n('KitSlideNumber')] : []),
      ...(meta ? [n('BlocksText', { body: para(meta), preset: 'h6' })] : []),
      ...(heading ? [n('BlocksHeading', { text: heading, size: 'h1', look: 'tight' })] : []),
      ...(subheading ? [n('BlocksText', { body: para(subheading) })] : []),
      ...(buttons.length
        ? [n('BlocksGroup', { _name: 'Buttons', direction: 'row', gap: 12, wrap: true }, buttons)]
        : []),
      ...(handle ? [productBar(ctx, handle)] : []),
    ],
  )
}

export function heroCarousel(p: LiquidProps, ctx: Ctx): Node {
  const blocks = (p.blocks ?? []) as ((typeof p.blocks & object)[number] & { disabled?: boolean })[]
  const firstShown = blocks.find((b) => !b.disabled)
  return ctx.n(
    'KitSection',
    {
      direction: 'column',
      gap: 0,
      contentWidth: 'full',
      behindHeader: true,
      paddingTop: px(p.padding_top),
      paddingBottom: px(p.padding_bottom),
    },
    [
      ctx.n(
        'KitCarousel',
        {
          perView: 1,
          perViewPhone: 1,
          gap: 0,
          autoplay: p.autoplay === true,
          interval: Math.max(px(p.autoplay_interval, 5) * 1.6, 8),
          arrows: p.show_arrows !== false,
          dots: p.show_dots !== false,
          controls: 'film',
          screen: p.height_mode === 'viewport',
          corner: true,
        },
        blocks.map((b) => {
          const node = slide(ctx, p, b, b === firstShown)
          // A slide switched off in the theme stays, switched off.
          return b.disabled ? { ...node, props: { ...node.props, _hidden: true } } : node
        }),
      ),
    ],
  )
}
