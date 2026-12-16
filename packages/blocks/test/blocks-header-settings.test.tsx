import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import KitMenuRow from '../src/components/blocks-kit/kit-menu-row'
import BlocksHeaderIcon from '../src/components/blocks-theme/blocks-header-icon'
import BlocksMenu from '../src/components/blocks-theme/blocks-menu'
import BlocksMenuDrawer from '../src/components/blocks-theme/blocks-menu-drawer'
import { toMenuLinks } from '../src/menu-links'
import { createBlocksConfig } from '../src/puck-config'

/** The fuller header: menu panels, the phone drawer's rows, the filled icons, the menu button. */
const html = renderToStaticMarkup
const menu = {
  title: 'Main',
  links: [
    {
      label: 'Shop',
      href: '/collections/all',
      links: [
        { label: 'Mice', href: '/collections/mice' },
        { label: 'Pads', href: '/collections/pads' },
      ],
    },
    {
      label: 'Explore',
      href: '/pages/explore',
      links: [{ label: 'Help', href: '/pages/help', links: [{ label: 'FAQ', href: '/faq' }] }],
    },
    { label: 'Sale', href: '/collections/sale' },
  ],
}

describe('Menu with panels', () => {
  it('keeps every link in the page and opens nothing by itself', () => {
    const out = html(
      <BlocksMenu heading="" layout="row" resolved={menu} panels={{ collection: 'best' }} />,
    )
    for (const href of ['/collections/mice', '/faq', '/collections/sale'])
      expect(out).toContain(`href="${href}"`)
    expect(out).toContain('aria-expanded="false"')
    expect(out).not.toContain('data-open=""')
    expect(out).toContain('All Shop')
  })
  it('stays the plain row without the setting', () => {
    const out = html(<BlocksMenu heading="" layout="row" resolved={menu} />)
    expect(out).not.toContain('<button')
    expect(out).not.toContain('/collections/mice')
  })
  it('loads sub-menus only for a block that shows them', async () => {
    const block = createBlocksConfig(async () => [], { loadMenu: async () => menu }).components
      .BlocksMenu as unknown as {
      resolveData: (d: unknown, p: unknown) => Promise<{ props: { resolved: typeof menu } }>
    }
    const links = async (props: object) =>
      (await block.resolveData({ props: { menu: 'main', ...props } }, {})).props.resolved.links
    expect((await links({ layout: 'row' }))[0]).not.toHaveProperty('links')
    expect((await links({ layout: 'row', panels: true }))[0]?.links).toHaveLength(2)
  })
})

describe('phone drawer rows', () => {
  it('opens sub-menus in place, three levels deep', () => {
    const out = html(<BlocksMenuDrawer resolved={menu} account />)
    expect(out).toContain('href="/account"')
    expect(out).toContain('<details')
    expect(out).toContain('href="/faq"')
  })
  it('draws nothing without links', () => {
    expect(html(<BlocksMenuDrawer resolved={null} />)).toBe('')
  })
})

describe('header icons', () => {
  it('keeps an empty count in the page for the theme script to fill', () => {
    expect(html(<BlocksHeaderIcon kind="cart" filled count={0} />)).toMatch(
      /data-cart-count=""[^>]*><\/span>/,
    )
    expect(html(<BlocksHeaderIcon kind="cart" filled count={3} />)).toContain('>3</span>')
    expect(html(<BlocksHeaderIcon kind="cart" count={0} />)).not.toContain('data-cart-count')
  })
  it('gives the wishlist row a hidden count and the theme row its switch', () => {
    const row = { label: 'Wishlist', icon: 'heart', link: '/pages/wishlist' }
    expect(html(<KitMenuRow {...row} kind="wishlist" />)).toMatch(/data-wishlist-count="" hidden/)
    expect(html(<KitMenuRow {...row} kind="theme" />)).toContain('data-theme-toggle')
    expect(html(<KitMenuRow {...row} kind="link" link="javascript:alert(1)" />)).toContain(
      'href="#"',
    )
  })
})

describe('toMenuLinks', () => {
  it('drops ids and empty sub-menus', () => {
    expect(
      toMenuLinks([
        { id: 'a', label: 'A', href: '/a', children: [] },
        { id: 'b', label: 'B', href: '/b', children: [{ id: 'c', label: 'C', href: '/c' }] },
      ]),
    ).toEqual([
      { label: 'A', href: '/a' },
      { label: 'B', href: '/b', links: [{ label: 'C', href: '/c' }] },
    ])
  })
})

describe('floating header', () => {
  const header = (props: object) => {
    const block = createBlocksConfig(async () => [], {}).components.BlocksHeader as unknown as {
      defaultProps: object
      render: (p: object) => React.ReactElement
    }
    return html(block.render({ ...block.defaultProps, content: () => null, ...props }))
  }
  it('is off until chosen, and then says so to the pieces inside it', () => {
    expect(header({})).not.toContain('data-float')
    expect(header({ float: true })).toContain('data-float=""')
  })
  it('draws no line under a floating bar, even with rounded corners on', () => {
    expect(header({ crest: true })).toContain('--bk-lip')
    expect(header({ crest: true, float: true })).not.toContain('--bk-lip')
  })
})
