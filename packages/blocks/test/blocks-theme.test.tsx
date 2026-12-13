import type { ComponentConfig } from '@puckeditor/core'
import { resolveAllData } from '@puckeditor/core'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import {
  copyrightText,
  groupLayout,
  hexColour,
} from '../src/components/blocks-theme/blocks-theme-styles'
import { BLOCKS_THEME_PACK, createBlocksConfig, sectionCategories } from '../src/puck-config'
import { BLOCKS_IN_GROUPS, BLOCKS_THEME_SECTIONS } from '../src/sections/blocks-theme'
import { renderBlock } from '../src/slots'

type Components = Record<string, ComponentConfig | undefined>

describe('group layout', () => {
  it('stacks a row into a column on a phone unless told not to', () => {
    expect(groupLayout({ direction: 'row' }).inner.className).toContain('flex-col md:flex-row')
    expect(groupLayout({ direction: 'row', stackOnPhone: false }).inner.className).toContain(
      'flex-row',
    )
    expect(groupLayout({ direction: 'row', stackOnPhone: false }).inner.className).not.toContain(
      'flex-col',
    )
    expect(groupLayout({ direction: 'column' }).inner.className).toContain('flex-col')
  })

  it('maps gap, align, justify, wrap and padding, in rem', () => {
    const { box, inner } = groupLayout({
      direction: 'row',
      gap: 48,
      align: 'center',
      justify: 'between',
      wrap: true,
      padding: 24,
      maxWidth: 360,
      grow: true,
    })
    expect(inner.style.gap).toBe('3rem')
    expect(inner.className).toContain('items-center')
    expect(inner.className).toContain('justify-between')
    expect(inner.className).toContain('flex-wrap')
    expect(box.style.padding).toBe('1.5rem')
    expect(box.style.maxWidth).toBe('22.5rem')
    expect(box.className).toContain('md:flex-1')
  })

  it('uses the theme unless an override is set, and ignores anything not a colour', () => {
    expect(groupLayout({}).box.style).toEqual({
      padding: undefined,
      maxWidth: undefined,
    })
    const framed = groupLayout({ borderColor: '#ff0000', background: '#111111' }).box.style
    expect(framed.border).toBe('var(--border-width, 1px) solid #ff0000')
    expect(framed.backgroundColor).toBe('#111111')
    expect(framed.borderRadius).toBe('var(--radius)')
    expect(groupLayout({ background: '#111', radius: '12' }).box.style.borderRadius).toBe('0.75rem')
    expect(hexColour('red;background:url(x)')).toBeUndefined()
    expect(groupLayout({ borderColor: 'red' }).box.style.border).toBeUndefined()
  })

  it('fills in the year and store name', () => {
    expect(copyrightText('© {year} {store}. All rights reserved.', 2026, 'Waimers')).toBe(
      '© 2026 Waimers. All rights reserved.',
    )
  })
})

describe('Blocks theme sections', () => {
  const config = createBlocksConfig(async () => [], {
    loadMenu: async (handle) =>
      handle === 'footer-shop'
        ? { title: 'Shop', links: [{ label: 'Mice', href: '/collections/mice' }] }
        : null,
    loadBrand: async () => ({ name: 'Waimers', logoUrl: null }),
  })
  const components = config.components as unknown as Components

  it('registers every group and block, each with defaults', () => {
    for (const type of BLOCKS_THEME_SECTIONS) {
      expect(components[type]?.render).toBeTypeOf('function')
      expect(components[type]?.defaultProps).toBeTypeOf('object')
    }
    expect(BLOCKS_IN_GROUPS).not.toContain('BlocksFooter')
  })

  it('offers them only in a theme with the Blocks pack', () => {
    expect(sectionCategories([]).blocksTheme).toBeUndefined()
    expect(sectionCategories([BLOCKS_THEME_PACK]).blocksTheme?.components).toContain('BlocksGroup')
  })

  it('draws a nested footer, menus and brand filled from the store', async () => {
    const footer = {
      type: 'BlocksFooter',
      props: {
        id: 'f',
        content: [
          {
            type: 'BlocksGroup',
            props: {
              id: 'top',
              direction: 'row',
              content: [
                {
                  type: 'BlocksGroup',
                  props: {
                    id: 'brand',
                    content: [
                      { type: 'BlocksLogo', props: { id: 'logo' } },
                      {
                        type: 'BlocksText',
                        props: { id: 'text', body: '<p>Built for the grind.</p>' },
                      },
                    ],
                  },
                },
                { type: 'BlocksMenu', props: { id: 'shop', menu: 'footer-shop', heading: '' } },
                { type: 'BlocksMenu', props: { id: 'gone', menu: 'no-such-menu', heading: '' } },
              ],
            },
          },
          { type: 'BlocksDivider', props: { id: 'div', style: 'dashed' } },
          { type: 'BlocksCopyright', props: { id: 'copy' } },
        ],
      },
    }
    const data = await resolveAllData(
      { root: { props: {} }, content: [footer] } as never,
      config as never,
    )
    const item = (data.content as { type: string; props: Record<string, unknown> }[])[0]
    if (!item) throw new Error('nothing resolved')
    const html = renderToStaticMarkup(<>{renderBlock(item, components, {})}</>)
    for (const id of ['f', 'top', 'brand', 'logo', 'text', 'shop', 'div', 'copy'])
      expect(html).toContain(`data-block-id="${id}"`)
    expect(html).not.toContain('data-block-id="gone"')
    expect(html).toContain('Waimers')
    expect(html).toContain('Built for the grind.')
    expect(html).toContain('href="/collections/mice"')
    expect(html).toContain('border-dashed')
    expect(html).toContain(`© ${new Date().getFullYear()} Waimers. All rights reserved.`)
    expect(html).toContain('flex-col md:flex-row')
  })
})
