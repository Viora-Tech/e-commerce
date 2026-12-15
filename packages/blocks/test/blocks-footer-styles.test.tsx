import { blocksFooterSection } from '@commerce/core/theme'
import { resolveAllData } from '@puckeditor/core'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { createBlocksConfig } from '../src/puck-config'
import { firstStyleDiffers, presetProps, presetsFor } from '../src/section-presets'
import { BLOCKS_FOOTER_STYLES } from '../src/sections/blocks-footer-styles'
import { BLOCKS_IN_GROUPS } from '../src/sections/blocks-theme'
import { renderBlock } from '../src/slots'

type Node = { type: string; props: Record<string, unknown> }

const config = createBlocksConfig(async () => [], {
  loadMenu: async (handle) => ({
    title: handle,
    links: [{ label: `${handle} link`, href: `/pages/${handle}` }],
  }),
  loadBrand: async () => ({ name: 'Waimers', logoUrl: null }),
})
const components = config.components as Record<
  string,
  { defaultProps?: Record<string, unknown> } | undefined
>
const defaultsOf = (type: string) => components[type]?.defaultProps
const footerDefaults = () => defaultsOf('BlocksFooter') ?? {}

/** Every block in a tree, at any depth. */
function walk(nodes: unknown, out: Node[] = []): Node[] {
  if (!Array.isArray(nodes)) return out
  for (const node of nodes as Node[]) {
    out.push(node)
    walk(node.props.content, out)
  }
  return out
}

async function html(props: Record<string, unknown>): Promise<string> {
  const data = await resolveAllData(
    { root: { props: {} }, content: [{ type: 'BlocksFooter', props: { ...props, id: 'f' } }] },
    config as never,
  )
  const item = (data.content as Node[])[0]
  if (!item) throw new Error('nothing resolved')
  return renderToStaticMarkup(<>{renderBlock(item, components as never, {})}</>)
}

describe('Blocks footer styles', () => {
  it('offers five styles, the first what the Add button adds', () => {
    expect(presetsFor('BlocksFooter').map((p) => p.id)).toEqual([
      'storeAndLinks',
      'storeAndLinksBig',
      'linksWithBadges',
      'newsletterFirst',
      'simple',
    ])
    expect(firstStyleDiffers('BlocksFooter', footerDefaults())).toBe(true)
    // Sections whose first style is their defaults are still added as they are.
    expect(firstStyleDiffers('Hero', defaultsOf('Hero') ?? {})).toBe(false)
  })

  it('builds each style only from blocks a group may hold', () => {
    for (const style of BLOCKS_FOOTER_STYLES) {
      const tree = walk(presetProps('BlocksFooter', style.id, footerDefaults()).content)
      expect(tree.length).toBeGreaterThan(3)
      for (const node of tree) expect(BLOCKS_IN_GROUPS).toContain(node.type)
    }
  })

  it('gives every block in a style the rest of its own defaults', () => {
    const props = presetProps('BlocksFooter', 'linksWithBadges', footerDefaults(), defaultsOf)
    for (const node of walk(props.content)) {
      const own = defaultsOf(node.type) ?? {}
      for (const key of Object.keys(own)) expect(node.props).toHaveProperty(key)
    }
    // The editor's own defaults are never shared with the new footer.
    expect(footerDefaults().content).toEqual([])
  })

  it('draws every style with its menus, copyright and look', async () => {
    for (const style of BLOCKS_FOOTER_STYLES) {
      const out = await html(presetProps('BlocksFooter', style.id, footerDefaults(), defaultsOf))
      expect(out, style.id).toContain('data-slot="blocks-footer"')
      expect(out, style.id).toContain('footer-shop link')
      expect(out, style.id).toContain('Waimers')
    }
    const big = await html(presetProps('BlocksFooter', 'storeAndLinksBig', footerDefaults()))
    expect(big).toContain('See all →')
    expect(big).toContain('footer-clothing link')
    const badges = await html(presetProps('BlocksFooter', 'linksWithBadges', footerDefaults()))
    expect(badges).toContain('data-slot="badge"')
    expect(badges).toContain('New arrivals')
    const news = await html(presetProps('BlocksFooter', 'newsletterFirst', footerDefaults()))
    expect(news).toContain('Join our newsletter')
    expect(news).toContain('Subscribe')
  })

  it('draws a footer saved before the styles exactly as it was stored', async () => {
    const stored = blocksFooterSection()
    const before = JSON.stringify(stored)
    const out = await html(stored.props)
    // Nothing rewrites a saved footer: its own tree, ids and words.
    expect(JSON.stringify(stored)).toBe(before)
    for (const id of ['blocks-footer-top', 'blocks-footer-newsletter', 'blocks-footer-bottom'])
      expect(out).toContain(`data-block-id="${id}"`)
    expect(out).toContain('Get drops first')
    expect(out).not.toContain('See all →')
    // An older footer that kept its background on the footer itself still paints it.
    expect(await html({ ...stored.props, background: '#112233' })).toContain('#112233')
  })
})
