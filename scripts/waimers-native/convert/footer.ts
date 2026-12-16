/**
 * Footer (`sections/footer.liquid`): three help cards, the About us column beside the link
 * columns (which fold on a phone), and a last row with the payment marks, policies, country
 * picker, copyright and a way back to the top.
 *
 * Sizes from `section-footer.css`: 64 px above (40 on a phone), cards 16 px apart, 40 px to the
 * line under them and 48 around the columns, six columns 32 px apart with About us two wide.
 */
import { type Ctx, type LiquidProps, type Node, para, safeText, scheme } from './kit'
import { themeLogo } from './logo'
import { socialLinks } from './social-links'

const text = (v: unknown) =>
  (typeof v === 'string' ? v : '')
    .replace(/<[^>]+>/g, '')
    .replace(/&amp;/g, '&')
    .trim()
type Settings = Record<string, unknown>

/** The theme's icon names in the Blocks icon set. */
const ICONS: Record<string, string> = {
  question: 'question',
  whatsapp: 'whatsapp',
  delivery: 'truck',
  discord: 'discord',
  guaranteed: 'verified',
  star: 'starFilled',
}
/** The store's payment methods with a logo; the live theme leaves American Express out. */
const PAYMENTS = ['UPI', 'Visa', 'Mastercard', 'RuPay']

const side = (top: number, bottom: number) => ({ top, bottom, left: 0, right: 0 })

function helpCard({ n }: Ctx, s: Settings): Node {
  const link = text(s.link)
  return n(
    'BlocksGroup',
    {
      _name: text(s.title) || 'Help card',
      direction: 'row',
      stackOnPhone: false,
      align: 'center',
      gap: 16,
      width: 'fill',
      surface: 'card',
      padding: { top: 16, bottom: 16, left: 24, right: 24 },
      ...(link ? { link, hover: 'raise', newTab: /^https?:/.test(link) } : {}),
    },
    [
      n('BlocksIcon', { icon: ICONS[text(s.icon)] ?? 'question', size: 'small', disc: true }),
      n('BlocksGroup', { _name: 'Words', gap: 2, width: 'fill', mobileWidth: 'fill' }, [
        n('BlocksText', {
          body: `<p>${safeText(text(s.title))}</p>`,
          look: 'itemTitle',
          tone: 'full',
        }),
        n('BlocksText', { body: para(text(s.text)), look: 'cardText' }),
      ]),
      ...(link ? [n('BlocksIcon', { icon: 'chevronRight', size: 'small', muted: true })] : []),
    ],
  )
}

function about(ctx: Ctx, s: Settings): Node {
  const { n } = ctx
  const heading = text(s.heading)
  const words = text(s.text)
  const links = s.show_social === true ? socialLinks(ctx) : []
  return n(
    'BlocksGroup',
    { _name: heading || 'About', gap: 28, phoneCenter: true, align: 'start', mobileWidth: 'fill' },
    [
      ...(s.show_logo === true
        ? [n('BlocksLogo', { ...themeLogo(ctx), logoWidth: 138.5, logoHeight: 36 })]
        : []),
      n('BlocksGroup', { _name: 'Words', gap: 24, phoneCenter: true, padding: side(12, 0) }, [
        ...(heading
          ? [n('BlocksText', { body: para(heading), look: 'columnTitle', tone: 'faint' })]
          : []),
        ...(words ? [n('BlocksText', { body: para(words), look: 'compact' })] : []),
      ]),
      ...(links.length ? [n('BlocksSocialIcons', { links, circles: true, size: 'large' })] : []),
    ],
  )
}

function column({ n }: Ctx, s: Settings): Node {
  const links = [1, 2, 3, 4, 5, 6]
    .map((i) => ({ label: text(s[`link_label_${i}`]), href: text(s[`link_url_${i}`]) }))
    .filter((l) => l.label && l.href)
  const menu = text(s.menu)
  return n('BlocksMenu', {
    heading: text(s.heading),
    menu,
    ...(menu ? {} : { source: 'own', links }),
    bright: true,
    tallLinks: true,
    foldOnPhone: true,
  })
}

export function footer(p: LiquidProps, ctx: Ctx): Node {
  const { n, t } = ctx
  const blocks = p.blocks ?? []
  const of = (type: string) => blocks.filter((b) => b.type === type).map((b) => b.settings)
  const cards = of('help_card')
  const cookieLink = JSON.stringify(of('column')).includes('#cookie-settings')
  if (scheme(p)) throw new Error("convert: only a Footer in the page's own colours is built")
  return n(
    'BlocksFooter',
    {
      direction: 'column',
      gap: 0,
      contentWidth: 'wide',
      paddingTop: 0,
      // The floating bar at the bottom of a phone covers this much.
      paddingBottom: { mobile: 80, tablet: 0 },
    },
    [
      ...(cards.length
        ? [
            n(
              'BlocksGroup',
              { _name: 'Help cards', mobileWidth: 'fill', padding: side(64, 40), phonePadding: 40 },
              [
                n(
                  'BlocksGrid',
                  { columns: 3, phoneColumns: '1', gap: 16, phoneGap: 12 },
                  cards.map((s) => helpCard(ctx, s)),
                ),
              ],
            ),
            n('BlocksDivider', { bleed: true }),
          ]
        : []),
      n(
        'BlocksGroup',
        {
          _name: 'Columns',
          mobileWidth: 'fill',
          padding: side(48, 48),
          phonePadding: 11,
          phoneBottomPadding: 48,
        },
        [
          n(
            'BlocksGrid',
            {
              columns: Number(p.columns) || 4,
              phoneColumns: '1',
              gap: 32,
              phoneGap: 4,
              firstWide: true,
            },
            [...of('text').map((s) => about(ctx, s)), ...of('column').map((s) => column(ctx, s))],
          ),
        ],
      ),
      n('BlocksDivider', { bleed: true }),
      n(
        'BlocksGroup',
        {
          _name: 'Last row',
          direction: 'row',
          wrap: true,
          align: 'center',
          justify: 'between',
          gap: 16,
          mobileWidth: 'fill',
          phoneCenter: true,
          padding: side(24, 24),
        },
        [
          ...(p.show_payment_icons === true
            ? [
                n('BlocksPaymentIcons', {
                  look: 'marks',
                  methods: PAYMENTS.map((label) => ({ label })),
                }),
              ]
            : []),
          ...(p.show_policies === true
            ? [
                n('BlocksMenu', {
                  heading: '',
                  source: 'policies',
                  layout: 'row',
                  smallLinks: true,
                  dots: true,
                  tallLinks: true,
                  ...(cookieLink ? { noCookieLink: true } : {}),
                }),
              ]
            : []),
          ...(p.show_localization === true ? [n('KitMarketPicker', {})] : []),
          n('BlocksCopyright', { text: '© {year} {store}.' }),
          n(
            'BlocksGroup',
            {
              _name: 'Back to top',
              direction: 'row',
              stackOnPhone: false,
              align: 'center',
              gap: 4,
              link: '#MainContent',
              hover: 'underline',
            },
            [
              n('BlocksText', {
                body: para(t('general.footer.back_to_top') || 'Back to top'),
                look: 'small',
              }),
              n('BlocksIcon', { icon: 'chevronUp', size: 'xsmall' }),
            ],
          ),
        ],
      ),
    ],
  )
}
