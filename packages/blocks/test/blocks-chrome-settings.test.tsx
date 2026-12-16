import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import KitMarketPicker from '../src/components/blocks-kit/kit-market-picker'
import BlocksEmailSignup from '../src/components/blocks-theme/blocks-email-signup'
import BlocksGroup from '../src/components/blocks-theme/blocks-group'
import BlocksLogo from '../src/components/blocks-theme/blocks-logo'
import BlocksMenu from '../src/components/blocks-theme/blocks-menu'
import { createBlocksConfig } from '../src/puck-config'

/** The settings the header, footer, newsletter and announcement bar of a converted theme use. */
const html = renderToStaticMarkup

describe('Group', () => {
  it('draws the same box until a new setting is used', () => {
    const plain = html(<BlocksGroup content={null} />)
    expect(plain).not.toMatch(/hidden|color-scheme|hover:/)
  })
  it('shows on the chosen screens, lifts when pointed at and opens a new tab', () => {
    const out = html(
      <BlocksGroup content={null} link="https://wa.me/1" newTab hover="lift" showOn="computer" />,
    )
    expect(out).toContain('max-lg:hidden')
    expect(out).toContain('hover:-translate-y-0.5')
    expect(out).toContain('target="_blank" rel="noopener noreferrer"')
  })
  it('keeps the phone space of the sides apart from the rest', () => {
    const out = html(
      <BlocksGroup content={null} padding={40} phonePadding={32} phoneSidePadding={24} />,
    )
    expect(out).toContain('--bk-phone-pad:2rem')
    expect(out).toContain('--bk-phone-side:1.5rem')
  })
})

describe('Menu', () => {
  const resolve = (props: Record<string, unknown>, options = {}) => {
    const menu = createBlocksConfig(async () => [], options).components.BlocksMenu as unknown as {
      resolveData: (d: unknown, p: unknown) => Promise<{ props: { resolved: unknown } }>
    }
    return menu.resolveData({ props }, {}).then((r) => r.props.resolved)
  }
  it('takes the links typed into it, leaving out half-filled ones', async () => {
    const links = [
      { label: 'All products', href: '/collections/all' },
      { label: '', href: '/x' },
      { label: 'No address', href: ' ' },
    ]
    expect(await resolve({ source: 'own', links })).toEqual({
      title: '',
      links: [{ label: 'All products', href: '/collections/all' }],
    })
  })
  it('lists the store policies when asked', async () => {
    const policies = { title: '', links: [{ label: 'Refunds', href: '/policies/refunds' }] }
    expect(await resolve({ source: 'policies' }, { loadPolicies: async () => policies })).toEqual(
      policies,
    )
  })
  it('folds on a phone behind a button that says what it opens', () => {
    const out = html(
      <BlocksMenu
        heading="Shop"
        foldOnPhone
        resolved={{ title: '', links: [{ label: 'Sale', href: '/sale' }] }}
      />,
    )
    expect(out).toContain('aria-expanded="false"')
    expect(out).toContain('max-md:hidden')
    expect(out).toContain('href="/sale"')
  })
})

describe('Logo', () => {
  it('swaps to its dark picture and keeps its place while it loads', () => {
    const out = html(
      <BlocksLogo
        width={140}
        height={36}
        image={{ url: '/a.png' }}
        darkImage={{ url: '/b.png' }}
      />,
    )
    expect(out).toContain('--logo-h-md:2.25rem')
    expect(out).toContain('/b.png')
  })
  it('draws one plain picture as before without them', () => {
    const out = html(<BlocksLogo width={140} image={{ url: '/a.png' }} />)
    expect(out).toContain('style="width:8.75rem"')
    expect(out.match(/<img/g)).toHaveLength(1)
  })
})

describe('Email signup', () => {
  it('sends the ticked topics with the address', () => {
    const out = html(
      <BlocksEmailSignup
        heading=""
        placeholder="Email"
        button="Subscribe"
        look="pill"
        topics={[{ label: 'Mice', tag: 'restock-mice' }]}
        topicsHeading="Tell me about"
        note="Two a month"
      />,
    )
    expect(out).toContain('name="topics"')
    expect(out).toContain('value="restock-mice"')
    expect(out).toContain('Two a month')
  })
})

describe('Country picker', () => {
  const countries = [
    { code: 'IN', label: 'India (INR ₹)' },
    { code: 'AE', label: 'United Arab Emirates (AED د.إ)' },
  ]
  it('posts the picked country and marks the current one', () => {
    const out = html(<KitMarketPicker resolved={{ current: 'AE', countries }} />)
    expect(out).toContain('action="/theme-actions/localization"')
    expect(out).toContain('value="AE" aria-current="true"')
    expect(out).not.toContain('<select')
  })
  it('is not drawn while the store sells to one country, but shows in the editor', () => {
    expect(html(<KitMarketPicker resolved={null} />)).toBe('')
    expect(html(<KitMarketPicker editing />)).toContain('India')
  })
})
