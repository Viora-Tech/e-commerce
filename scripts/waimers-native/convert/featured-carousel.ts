/**
 * Featured carousel (`sections/featured-carousel.liquid`): one product at a time, sold in place.
 * Each slide is a Product block holding the lockup (`snippets/featured-lockup.liquid`): the framed
 * gallery beside the name, price, option picker, quantity and Add to cart, then share and help on
 * one line and the way to the full page under a rule.
 *
 * Sizes from `section-featured-carousel.css` and `section-featured-product.css`: heading 32 px over
 * the slides, 48 px between the two halves (32 on a phone), 16 px between the rows of the right one.
 */
import { type Ctx, kicker, type LiquidProps, type Node, px, scheme, space, title } from './kit'

const text = (v: unknown) => (typeof v === 'string' ? v.trim() : '')
const pad = (top: number, bottom = 0) => ({ top, bottom, left: 0, right: 0 })

function aside(ctx: Ctx, p: LiquidProps): Node[] {
  const share = p.show_share !== false
  const help = p.show_help !== false
  if (!share && !help) return []
  const t = ctx.t
  return [
    ctx.n(
      'BlocksGroup',
      {
        _name: 'Share and help',
        direction: 'row',
        align: 'center',
        justify: 'between',
        wrap: true,
        stackOnPhone: false,
        padding: pad(40),
      },
      [
        ...(share
          ? [
              ctx.n('BlocksProductShare', {
                label: t('products.share.label') || 'Share',
                plain: true,
              }),
            ]
          : []),
        ...(help
          ? [
              ctx.n(
                'BlocksGroup',
                {
                  _name: 'Help',
                  direction: 'row',
                  align: 'center',
                  gap: 8,
                  stackOnPhone: false,
                  link: text(p.help_link) || '/pages/contact',
                },
                [
                  ctx.n('BlocksIcon', { icon: 'question', size: 'xsmall', label: '' }),
                  ctx.n('BlocksText', {
                    body: `<p><u>${t('products.need_help') || 'Need help?'}</u></p>`,
                  }),
                ],
              ),
            ]
          : []),
      ],
    ),
  ]
}

function slide(ctx: Ctx, p: LiquidProps, s: Record<string, unknown>): Node | null {
  const handle = text(s.product)
  if (!handle) return null
  const { n, t } = ctx
  const eyebrow = text(s.eyebrow)
  const media = n('BlocksGroup', { _name: 'Pictures', width: 'fill', mobileWidth: 'fill' }, [
    n('BlocksProductGallery', { ratio: 'wide', framed: true }),
  ])
  const details = n(
    'BlocksGroup',
    { _name: 'Details', width: 'fill', mobileWidth: 'fill', gap: 16 },
    [
      n('BlocksGroup', { _name: 'Buy box', gap: 16, maxWidth: 560 }, [
        ...(eyebrow ? [kicker(ctx, eyebrow)] : []),
        n('BlocksProductTitle', { size: 'tight', level: 'h2' }),
        n('BlocksProductPrice', { showSaving: false, showTaxNote: false, plain: true }),
        n('BlocksVariantPicker', { look: 'swatches', fine: true }),
        // The theme asks for Shopify's own checkout button here, which its imported copy never draws.
        n('BlocksBuyButtons', {
          addStyle: 'raised',
          showBuyNow: false,
          showNotify: true,
          notifyHeading: t('products.notify.sold_out') || 'Currently out of stock',
          // Ours shows for the picked variant, so the theme's "Every variant is gone" would be untrue.
          notifyText: "Leave your details and we'll let you know when it's back.",
        }),
        ...aside(ctx, p),
        n(
          'BlocksGroup',
          { _name: 'Full details', gap: 24, padding: pad(12), link: `/products/${handle}` },
          [
            n('BlocksDivider'),
            n(
              'BlocksGroup',
              { direction: 'row', align: 'center', justify: 'center', gap: 8, stackOnPhone: false },
              [
                n('BlocksText', {
                  body: `<p><strong>${t('products.view_full_details') || 'View full details'}</strong></p>`,
                  tone: 'full',
                  look: 'lead',
                }),
                n('BlocksIcon', { icon: 'arrowRight', size: 'small', label: '' }),
              ],
            ),
          ],
        ),
      ]),
    ],
  )
  return n('KitProduct', { productHandle: handle }, [
    n(
      'BlocksGroup',
      { _name: 'Product', direction: 'row', align: 'center', gap: 48 },
      p.image_side === 'right' ? [details, media] : [media, details],
    ),
  ])
}

export function featuredCarousel(p: LiquidProps, ctx: Ctx): Node {
  const heading = text(p.heading)
  const eyebrow = text(p.eyebrow)
  const slides = (p.blocks ?? [])
    .map((b) => slide(ctx, p, b.settings))
    .filter((x): x is Node => !!x)
  return ctx.n(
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
      ...(heading || eyebrow
        ? [
            ctx.n('BlocksGroup', { direction: 'column', gap: 8 }, [
              ...(eyebrow ? [kicker(ctx, eyebrow)] : []),
              ...(heading ? [title(ctx, heading)] : []),
            ]),
          ]
        : []),
      ctx.n(
        'BlocksGroup',
        {
          _name: 'Panel',
          surface: 'panel',
          glow: 'left',
          mobileWidth: 'fill',
          padding: { top: 36, bottom: 32, left: 36, right: 36 },
          phonePadding: 16,
          phoneSidePadding: 16,
        },
        [
          ctx.n(
            'KitCarousel',
            {
              perView: 1,
              perViewPhone: 1,
              gap: 0,
              autoplay: p.autoplay === true,
              interval: px(p.autoplay_interval, 7),
              arrows: true,
              dots: true,
              controls: 'below',
              corner: true,
            },
            slides,
          ),
        ],
      ),
    ],
  )
}
