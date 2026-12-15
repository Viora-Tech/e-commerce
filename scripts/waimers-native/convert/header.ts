/**
 * Header (`sections/header.liquid`): the menu at the left with its full-width panels, the logo in
 * the middle, and search, cart and the menu button at the right; on a phone the drawer's button
 * and the logo alone, as the dock at the bottom of the screen has search and cart.
 *
 * Sizes from `section-header.css`: 76 px tall (16 px around 44), 36 px round buttons 4 px apart,
 * a logo 34 px tall (30 on a phone), a 264 px menu panel.
 */
import type { Ctx, LiquidProps, Node } from './kit'
import { themeLogo } from './logo'

const text = (v: unknown) => (typeof v === 'string' ? v.trim() : '')
const LOGO = { logoWidth: 132, logoHeight: 34, phoneWidth: 117 }
const ROW = { direction: 'row', stackOnPhone: false, align: 'center' }

/** The menu button's rows, in the theme's order and words. */
function moreRows({ n, t }: Ctx, p: LiquidProps): Node[] {
  const row = (label: string, icon: string, link: string, props = {}) =>
    n('KitMenuRow', { label, icon, link, ...props })
  return [
    row(t('customers.account') || 'Account', 'user', '/account'),
    ...(p.show_wishlist === true
      ? [
          row(t('general.wishlist') || 'Wishlist', 'heart', '/pages/wishlist', {
            kind: 'wishlist',
          }),
        ]
      : []),
    row(t('general.nav.track_order') || 'Track an order', 'truck', '/pages/tracking'),
    row(t('general.nav.help_faq') || 'Help & FAQ', 'question', '/pages/faq'),
    n('KitMenuRow', { label: '', kind: 'theme', line: true }),
  ]
}

export function header(p: LiquidProps, ctx: Ctx): Node {
  const { n } = ctx
  const menu = text(p.menu)
  if (p.logo_position !== 'center' || p.sticky !== 'always')
    throw new Error('convert: only a sticky Header with the logo in the middle is built')
  const logo = themeLogo(ctx)
  return n(
    'BlocksHeader',
    {
      ...ROW,
      justify: 'between',
      gap: 32,
      contentWidth: 'wide',
      paddingTop: 18,
      paddingBottom: 18,
      sticky: true,
      divider: false,
      crest: true,
    },
    [
      n('BlocksGroup', { _name: 'Menu', ...ROW, width: 'fill', mobileWidth: 'fill' }, [
        n('BlocksMobileMenu', {
          menu,
          rows: true,
          account: true,
          upToTablet: true,
          head: [n('BlocksLogo', { ...logo, logoWidth: 117, logoHeight: 30 })],
          foot: [n('KitMarketPicker', {})],
        }),
        n('BlocksGroup', { _name: 'Computer menu', ...ROW, showOn: 'computer' }, [
          n('BlocksMenu', {
            menu,
            heading: '',
            layout: 'row',
            panels: true,
            preview: p.show_menu_images === true ? text(p.preview_collection) : '',
          }),
        ]),
      ]),
      n('BlocksGroup', { _name: 'Logo', keepWidth: true }, [n('BlocksLogo', { ...logo, ...LOGO })]),
      n(
        'BlocksGroup',
        { _name: 'Icons', ...ROW, justify: 'end', gap: 4, width: 'fill', mobileWidth: 'fill' },
        [
          n('BlocksGroup', { _name: 'Search and cart', ...ROW, gap: 4, showOn: 'tabletUp' }, [
            n('BlocksSearchIcon', {
              opens: 'panel',
              popular: text(p.search_popular_terms),
              menu,
              menuItem: 'Brands',
              collection: text(p.search_featured_collection),
            }),
            n('BlocksCartIcon', { look: 'filled' }),
          ]),
          n('BlocksGroup', { _name: 'Menu button', ...ROW, showOn: 'computer' }, [
            n('KitDropdown', { label: 'Menu' }, moreRows(ctx, p)),
          ]),
        ],
      ),
    ],
  )
}
