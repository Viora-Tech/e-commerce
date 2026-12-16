import type { ComponentConfig } from '@puckeditor/core'
import { resolveAllData } from '@puckeditor/core'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import {
  BLOCK_COLOUR_KEYS,
  BUTTON,
  colourVars,
  copyrightText,
  FOOTER_INNER,
  groupLayout,
  hexColour,
  leafBox,
  menuView,
  paddingStyle,
  presetOf,
  sectionLayout,
} from '../src/components/blocks-theme/blocks-theme-styles'
import { BLOCKS_THEME_PACK, createBlocksConfig, sectionCategories } from '../src/puck-config'
import {
  BLOCKS_IN_GROUPS,
  BLOCKS_PAGE_SECTIONS,
  BLOCKS_THEME_SECTIONS,
} from '../src/sections/blocks-theme'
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
    expect(box.style.paddingTop).toBe('1.5rem')
    expect(box.style.paddingRight).toBe('1.5rem')
    expect(box.style.maxWidth).toBe('22.5rem')
    expect(box.className).toContain('md:flex-1')
  })

  it('uses the theme unless an override is set, and ignores anything not a colour', () => {
    expect(groupLayout({}).box.style).toEqual({ maxWidth: undefined })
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

describe('Blocks theme colours', () => {
  it('maps each override to the theme token it replaces', () => {
    expect(colourVars({ text: '#112233' })).toEqual({
      '--foreground': '#112233',
      '--muted-foreground': 'color-mix(in oklab, #112233 72%, transparent)',
      color: '#112233',
    })
    expect(colourVars({ button: '#E11D48', buttonText: '#FFFFFF', input: '#333333' })).toEqual({
      '--primary': '#E11D48',
      '--button': '#E11D48',
      '--primary-foreground': '#FFFFFF',
      '--button-foreground': '#FFFFFF',
      '--input': '#333333',
    })
    expect(colourVars({ line: '#444444' })).toEqual({ '--border': '#444444' })
    expect(colourVars({ pill: '#555555' })).toEqual({ '--border': '#555555' })
    expect(colourVars({ background: '#000000' })).toEqual({ '--background': '#000000' })
  })

  it('keeps the theme for empty or bad values', () => {
    expect(colourVars(undefined)).toEqual({})
    expect(colourVars({ text: '', button: 'red;x:y', line: 'blue' })).toEqual({})
  })

  it("reads a group's colours, falling back to the older top-level ones", () => {
    const style = groupLayout({
      colours: { background: '#101010', text: '#EEEEEE', border: '#222222' },
    }).box.style as Record<string, unknown>
    expect(style.backgroundColor).toBe('#101010')
    expect(style.border).toBe('var(--border-width, 1px) solid #222222')
    expect(style['--foreground']).toBe('#EEEEEE')
    expect(style['--border']).toBe('#222222')
    expect(
      groupLayout({ background: '#111111', colours: { background: '' } }).box.style.backgroundColor,
    ).toBe('#111111')
  })

  it('fills the default button from --primary, winning over the base reset', () => {
    expect(BUTTON.default).toContain('bg-(--button,var(--primary))!')
    expect(BUTTON.default).toContain('text-(--button-foreground,var(--primary-foreground))!')
    expect(BUTTON.outline).toContain(
      'border-[color-mix(in_oklab,var(--foreground)_40%,transparent)]!',
    )
    expect(BUTTON.outline).toContain('border-[length:max(1px,var(--border-width))]!')
  })

  it('centres the footer content box (1280 px between 80 px sides)', () => {
    expect(FOOTER_INNER.style.marginInline).toBe('auto')
    expect(FOOTER_INNER.className).toContain('max-w-[90rem]')
    expect(FOOTER_INNER.className).toContain('lg:px-20')
  })
})

describe('Menu block with no links', () => {
  it('hides on the store and hints in the editor', () => {
    expect(menuView(3, false)).toBe('links')
    expect(menuView(0, false)).toBe('hidden')
    expect(menuView(0, true)).toBe('hint')
  })
})

describe('Blocks theme Colours settings', () => {
  const components = createBlocksConfig(async () => []).components as unknown as Record<
    string,
    ComponentConfig & {
      fields: Record<
        string,
        { type: string; objectFields?: Record<string, { colourPicker?: boolean }> }
      >
    }
  >

  it("file every block's settings under Shopify's sections: colours, then padding last", () => {
    for (const type of BLOCKS_THEME_SECTIONS) {
      const fields = components[type]?.fields ?? {}
      const page = BLOCKS_PAGE_SECTIONS.includes(type)
      // A page section ends with Custom CSS, which the panel draws as its own folded row.
      expect(Object.keys(fields).at(-1), type).toBe(page ? 'customCss' : 'padding')
      const names = Object.keys(fields).filter((name) => name !== 'customCss')
      expect(names.at(-1), type).toBe(page ? 'paddingBottom' : 'padding')
      const colours = fields.colours as unknown as {
        section?: string
        flat?: boolean
        objectFields?: Record<string, { colourPicker?: boolean }>
      }
      expect(colours.section, type).toBe('Appearance')
      expect(colours.flat).toBe(true)
      const sub = colours.objectFields ?? {}
      expect(Object.keys(sub), type).toEqual([...(BLOCK_COLOUR_KEYS[type] ?? [])])
      for (const f of Object.values(sub)) expect(f.colourPicker).toBe(true)
      const defaults = components[type]?.defaultProps as { colours?: Record<string, string> }
      expect(Object.values(defaults.colours ?? {}).every((v) => v === '')).toBe(true)
      for (const [name, field] of Object.entries(fields)) {
        if ((field as { type: string }).type === 'slot' || name === 'customCss') continue
        expect((field as { section?: string }).section, `${type}.${name}`).toBeTruthy()
      }
    }
  })

  it("paints a leaf block's overrides as tokens on a box with no layout", () => {
    const html = renderToStaticMarkup(
      <>
        {renderBlock(
          {
            type: 'BlocksButton',
            props: {
              id: 'b',
              label: 'Go',
              href: '/x',
              colours: { button: '#E11D48', buttonText: '' },
            },
          },
          components as never,
          {},
        )}
      </>,
    )
    expect(html).toContain('display:contents')
    expect(html).toContain('--primary:#E11D48')
    const plain = renderToStaticMarkup(
      <>
        {renderBlock(
          { type: 'BlocksButton', props: { id: 'b', label: 'Go' } },
          components as never,
          {},
        )}
      </>,
    )
    expect(plain).not.toContain('display:contents')
  })

  it('shows the Pick a menu hint only in the editor', () => {
    const menu = { type: 'BlocksMenu', props: { id: 'm', menu: '', heading: 'Help' } }
    const live = renderToStaticMarkup(<>{renderBlock(menu, components as never, {})}</>)
    expect(live).not.toContain('data-block-id="m"')
    const editing = renderToStaticMarkup(
      <>{renderBlock(menu, components as never, { metadata: { designMode: true } })}</>,
    )
    expect(editing).toContain('Pick a menu')
    expect(editing).toContain('Help')
  })
})

describe('Blocks theme layout settings', () => {
  it('pads each side in rem, a plain number on every side', () => {
    expect(paddingStyle({ top: 16, left: 8 })).toEqual({
      paddingTop: '1rem',
      paddingLeft: '0.5rem',
    })
    expect(paddingStyle(16)).toEqual({
      paddingTop: '1rem',
      paddingBottom: '1rem',
      paddingLeft: '1rem',
      paddingRight: '1rem',
    })
    expect(paddingStyle(undefined)).toEqual({})
  })

  it('gives a leaf block a box only when a setting needs one', () => {
    expect(leafBox({ width: 'fit', alignment: 'left', padding: { top: 0 } })).toEqual({
      real: false,
      style: {},
    })
    expect(leafBox({ colours: { text: '#111111' } }).style.display).toBe('contents')
    const box = leafBox({
      width: 'fill',
      alignment: 'center',
      maxWidth: 'narrow',
      padding: { top: 8 },
    })
    expect(box.real).toBe(true)
    expect(box.style).toMatchObject({
      alignSelf: 'stretch',
      width: '100%',
      alignItems: 'center',
      textAlign: 'center',
      maxWidth: '30rem',
      paddingTop: '0.5rem',
    })
    expect(leafBox({ colours: { background: '#222222' } }).style.backgroundColor).toBe('#222222')
  })

  it("maps a group's size, borders and height", () => {
    const solid = groupLayout({ borderStyle: 'solid', borderWidth: 2 }).box.style
    expect(solid.border).toBe('0.125rem solid var(--border)')
    expect(
      groupLayout({ borderStyle: 'none', colours: { border: '#ff0000' } }).box.style.border,
    ).toBeUndefined()
    expect(groupLayout({ width: 'fill' }).box.className).toContain('md:flex-1')
    expect(groupLayout({ width: 'fit', grow: true }).box.className).toContain('md:flex-1')
    expect(groupLayout({ width: 'fit' }).box.className).not.toContain('md:flex-1')
    expect(groupLayout({ mobileWidth: 'fill' }).box.className).toContain('max-md:w-full')
    expect(groupLayout({ height: 'fill' }).inner.className).toContain('h-full')
  })

  it('reads typography presets, falling back for unknown ones', () => {
    expect(presetOf('h5', 'p')).toBe('h5')
    expect(presetOf('h9', 'p')).toBe('p')
  })

  it('makes a group with a block link a link', () => {
    const components = createBlocksConfig(async () => []).components as unknown as Components
    const html = renderToStaticMarkup(
      <>
        {renderBlock(
          { type: 'BlocksGroup', props: { id: 'g', content: [], link: '/pages/about' } },
          components as never,
          {},
        )}
      </>,
    )
    expect(html).toContain('<a href="/pages/about"')
  })
})

describe('Footer works like a group', () => {
  const components = createBlocksConfig(async () => []).components as unknown as Record<
    string,
    { fields?: Record<string, { section?: string }> }
  >
  const footer = (props: Record<string, unknown>) =>
    renderToStaticMarkup(
      <>
        {renderBlock(
          {
            type: 'BlocksFooter',
            props: { id: 'f', content: [{ type: 'BlocksDivider', props: { id: 'd' } }], ...props },
          } as never,
          components as never,
          {},
        )}
      </>,
    )
  // The footer's markup before it had Layout settings (a page-width column).
  const BEFORE =
    '<footer data-block-id="f" data-slot="blocks-footer" data-bk-root="" class="overflow-x-clip bg-(--background) font-(family-name:--font-body) text-(--foreground)"><div class="w-full max-w-[90rem] px-5 md:px-10 lg:px-20" style="margin-inline:auto;padding-top:4rem;padding-bottom:3rem"><div class="flex flex-col" style="gap:2.5rem"><hr data-slot="separator" data-block-id="d" class="w-full shrink-0 border-0 border-t-(length:--border-width) border-solid border-(--border)"/></div></div></footer>'

  it('draws exactly the old markup by default and for a footer saved before Layout', () => {
    expect(footer({})).toBe(BEFORE)
    expect(footer({ paddingTop: 64, paddingBottom: 48, gap: 40 })).toBe(BEFORE)
  })

  it("uses the Group block's own Layout fields, then Size, Appearance and Padding", () => {
    const fields = components.BlocksFooter?.fields ?? {}
    const group = components.BlocksGroup?.fields ?? {}
    for (const key of ['direction', 'align', 'justify', 'gap', 'wrap', 'stackOnPhone'])
      expect(fields[key], key).toEqual(group[key])
    const sections = Object.values(fields)
      .map((field) => field.section)
      .filter((s, i, all) => s && all.indexOf(s) === i)
    expect(sections).toEqual(['Layout', 'Size', 'Appearance', 'Padding'])
  })

  it('pads per screen size only once a size has its own value', () => {
    const html = footer({ paddingTop: { mobile: 16, tablet: 32, desktop: 0 } })
    expect(html).toContain('pt-(--bk-pt) md:pt-(--bk-pt-md) lg:pt-(--bk-pt-lg)')
    expect(html).toContain('--bk-pt:1rem;--bk-pt-md:2rem;--bk-pt-lg:0rem')
    // The other side stays the plain number it was.
    expect(html).toContain('padding-bottom:3rem')
  })

  it('draws a picture behind its blocks, and nothing extra without one', () => {
    expect(footer({ backgroundImage: { url: '', alt: '' }, entranceAnimation: 'none' })).toBe(
      BEFORE,
    )
    const html = footer({ backgroundImage: { url: '/desk.webp' }, overlay: 30 })
    expect(html).toContain('src="/desk.webp"')
    expect(html).toContain('opacity:0.3')
  })

  it('lays its blocks out from the settings', () => {
    const html = footer({ direction: 'row', align: 'center', justify: 'between', wrap: true })
    expect(html).toContain(
      'class="flex flex-col md:flex-row flex-wrap items-center justify-between"',
    )
    const full = sectionLayout({ contentWidth: 'full', paddingTop: 16 })
    expect(full.outer).toEqual({
      className: 'w-full',
      style: { paddingTop: '1rem', paddingBottom: undefined },
    })
    expect(sectionLayout({ direction: 'row', stackOnPhone: false }).inner.className).toBe(
      'flex flex-row',
    )
  })
})
