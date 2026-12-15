import type { ComponentConfig } from '@puckeditor/core'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { createBlocksConfig } from '../src/puck-config'
import { BLOCKS_IN_GROUPS, BLOCKS_PAGE_SECTIONS } from '../src/sections/blocks-theme'
import { renderBlock } from '../src/slots'

type Item = { type: string; props: Record<string, unknown> }
const components = createBlocksConfig(async () => []).components as unknown as Record<
  string,
  ComponentConfig & { defaultProps?: Record<string, unknown> }
>

/** A section as a new one from the Add panel starts, ids filled in as Puck does on insert. */
function fresh(type: string, props: Record<string, unknown> = {}): Item {
  let n = 0
  const withIds = (item: Item): Item => {
    const next: Record<string, unknown> = { ...item.props, id: `${item.type}-${n++}` }
    for (const [key, value] of Object.entries(next))
      if (Array.isArray(value) && value.every((v) => v && typeof v === 'object' && 'type' in v))
        next[key] = (value as Item[]).map(withIds)
    return { type: item.type, props: next }
  }
  return withIds({ type, props: { ...components[type]?.defaultProps, ...props } })
}

const html = (item: Item, puck: Record<string, unknown> = {}) =>
  renderToStaticMarkup(renderBlock(item as never, components as never, puck) as never)

describe('Blocks page sections', () => {
  it('are sections, never offered inside a group', () => {
    for (const type of BLOCKS_PAGE_SECTIONS) {
      expect(BLOCKS_IN_GROUPS, type).not.toContain(type)
      expect(components[type]?.label, type).toBeTruthy()
    }
  })

  it('give a block without an id no key, so id-less starting content has no duplicate keys', () => {
    // The Add panel preview draws a section's starting content before Puck fills the ids; an
    // empty key on every sibling was a duplicate-key error in the editor.
    const node = renderBlock({ type: 'BlocksText', props: {} } as never, components as never, {})
    expect((node as { key: string | null }).key).toBeNull()
    const kept = renderBlock(
      { type: 'BlocksText', props: { id: 't1' } } as never,
      components as never,
      {},
    )
    expect((kept as { key: string | null }).key).toBe('t1')
  })

  it('start an announcement bar as a centred accent row with its text', () => {
    const out = html(fresh('BlocksAnnouncementBar'))
    expect(out).toContain('data-slot="announcement-bar"')
    expect(out).toContain('--background:var(--primary)')
    expect(out).toContain('Free shipping on prepaid orders across India')
    expect(out).toContain('flex flex-row items-center justify-center')
    expect(out).not.toContain('data-dismissible')
    expect(out).not.toContain('<a ')
  })

  it('links the whole bar and offers a close button when asked', () => {
    const out = html(
      fresh('BlocksAnnouncementBar', { href: '/collections/all', dismissible: true }),
    )
    expect(out).toContain('href="/collections/all"')
    expect(out).toContain('data-dismissible=""')
    expect(out).toContain('aria-label="Close"')
    expect(html(fresh('BlocksAnnouncementBar', { href: 'javascript:alert(1)' }))).not.toContain(
      'javascript:',
    )
  })

  it('starts a header as a sticky row: phone menu, logo, menu, then the icons', () => {
    const header = fresh('BlocksHeader')
    const types = (header.props.content as Item[]).map((c) => c.type)
    expect(types).toEqual(['BlocksMobileMenu', 'BlocksLogo', 'BlocksMenu', 'BlocksGroup'])
    const out = html(header, { metadata: { appBlockContext: { cartCount: 3 }, designMode: true } })
    expect(out).toMatch(/^<header[^>]*data-slot="blocks-header"/)
    expect(out).toContain('sticky top-0 z-40')
    expect(out).toContain('flex flex-row items-center justify-between')
    expect(out).toContain('href="/search"')
    expect(out).toContain('href="/account"')
    expect(out).toContain('aria-label="Cart, 3 items"')
    expect(out).toContain('>3</span>')
    // No menu loader here: in the editor the menu hints, the phone button still shows.
    expect(out).toContain('Pick a menu')
    expect(out).toContain('aria-label="Open menu"')
  })

  it('hides empty menus on the live store and drops the count bubble at zero', () => {
    const out = html(fresh('BlocksHeader'))
    expect(out).not.toContain('Pick a menu')
    expect(out).not.toContain('Open menu')
    expect(out).toContain('aria-label="Cart"')
  })

  it('starts a hero centred on the muted surface, with a heading, text and two buttons', () => {
    const out = html(fresh('BlocksHero'))
    expect(out).toContain('data-slot="blocks-hero"')
    expect(out).toContain('bg-(--muted)')
    expect(out).toContain('min-h-[32rem]')
    expect(out).toContain('Gear that keeps up with you')
    expect(out).toContain('href="/collections/all"')
    expect(out).toContain('href="/pages/about"')
    expect(out).not.toContain('<video')
  })

  it('paints light words over a background image or video with an overlay', () => {
    const out = html(
      fresh('BlocksHero', {
        backgroundImage: { url: 'https://cdn.test/hero.jpg', alt: '' },
        backgroundVideo: 'https://cdn.test/hero.mp4',
        overlay: 60,
        height: 'large',
      }),
    )
    expect(out).toContain('src="https://cdn.test/hero.jpg"')
    expect(out).toContain('src="https://cdn.test/hero.mp4"')
    expect(out).toContain('opacity:0.6')
    expect(out).toContain('--foreground:#ffffff')
    expect(out).toContain('min-h-[40rem]')
    expect(html(fresh('BlocksHero', { backgroundVideo: 'javascript:x' }))).not.toContain('<video')
  })
})
