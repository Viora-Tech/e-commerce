/**
 * Hero carousel (`sections/hero-carousel.liquid`): films edge to edge that fill the screen under
 * the header, one Slide block each, in a Carousel with its controls on the picture. A slide holds
 * the slide number, its words and buttons when it has any, and the product bar at the bottom: the
 * shared Product card with its picture, name and price in a row on a blurred strip.
 *
 * Sizes from `section-hero-carousel.css`: the bar is 52 px of picture inside 8 px, 12 px apart.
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
        colours: { background: '#0c0c106b', border: '#ffffff29' },
      },
      [
        n('BlocksCardImage', { hover: 'none', plate: true }),
        n('BlocksGroup', { _name: 'Name and price', width: 'fill', mobileWidth: 'fill', gap: 2 }, [
          n('BlocksCardTitle', { size: 'small', lines: 'one', font: 'heading' }),
          n('BlocksCardPrice', { showCompare: false, showFrom: false, status: true }),
        ]),
        n(
          'BlocksGroup',
          {
            _name: 'Shop',
            keepWidth: true,
            direction: 'row',
            align: 'center',
            gap: 6,
            stackOnPhone: false,
            padding: pad(10, 16),
            radius: '12',
            colours: { background: '#ffffff', text: '#17171a' },
          },
          [
            n('BlocksText', { body: para(t('sections.hero.bar_cta') || 'Shop'), preset: 'h5' }),
            n('BlocksIcon', { icon: 'arrowRight', size: 'small', label: '' }),
          ],
        ),
      ],
    ),
  ])
}

function slide(ctx: Ctx, p: LiquidProps, type: string, s: Settings, first: boolean): Node {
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
  const poster = url(video?.poster) || url(s.poster)
  return n(
    'BlocksSlide',
    {
      look: 'film',
      image: { url: poster || url(s.image), alt: '' },
      video: url(video) || text(s.video_url),
      mobileVideo: text(video?.mobileUrl),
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
          interval: px(p.autoplay_interval, 5),
          arrows: p.show_arrows !== false,
          dots: p.show_dots !== false,
          controls: 'film',
          screen: p.height_mode === 'viewport',
          scrollCue: p.show_scroll_cue
            ? text(p.scroll_cue_text) || ctx.t('sections.hero.scroll_cue') || 'Scroll'
            : '',
        },
        blocks.map((b) => {
          const node = slide(ctx, p, b.type, b.settings, b === firstShown)
          // A slide switched off in the theme stays, switched off.
          return b.disabled ? { ...node, props: { ...node.props, _hidden: true } } : node
        }),
      ),
    ],
  )
}
