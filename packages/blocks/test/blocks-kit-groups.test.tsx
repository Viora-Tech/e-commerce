import type { ComponentConfig } from '@puckeditor/core'
import type { ReactNode } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { createBlocksConfig } from '../src/puck-config'
import { BLOCKS_KIT_CHILDREN } from '../src/sections/blocks-kit'
import { BLOCKS_IN_GROUPS } from '../src/sections/blocks-theme'

type Components = Record<string, ComponentConfig | undefined>
const components = () => createBlocksConfig(async () => [], {}).components as unknown as Components

/** A slot as the storefront passes it: draws `items` in an element with the given class. */
const slot =
  (...items: string[]) =>
  (p?: { className?: string }) => (
    <div className={p?.className}>
      {items.map((t) => (
        <span key={t}>{t}</span>
      ))}
    </div>
  )

const draw = (type: string, props: Record<string, unknown> = {}) => {
  const config = components()[type]
  if (!config?.render) throw new Error(`no ${type}`)
  const Render = config.render as (p: Record<string, unknown>) => ReactNode
  return renderToStaticMarkup(Render({ ...config.defaultProps, id: 'b1', ...props }))
}
const editing = { puck: { isEditing: true } }
const allow = (type: string) =>
  (components()[type]?.fields as Record<string, { allow?: string[] }> | undefined)?.content?.allow

describe('kit groups', () => {
  it('lets Tabs take only Tab blocks and Accordion only rows; children go nowhere else', () => {
    expect(allow('KitTabs')).toEqual(['KitTab'])
    expect(allow('KitAccordion')).toEqual(['KitAccordionItem'])
    expect(allow('KitCarousel')).toEqual(BLOCKS_IN_GROUPS)
    expect(allow('KitTab')).toEqual(BLOCKS_IN_GROUPS)
    for (const child of BLOCKS_KIT_CHILDREN) expect(BLOCKS_IN_GROUPS).not.toContain(child)
    expect(BLOCKS_IN_GROUPS).toEqual(
      expect.arrayContaining(['KitCarousel', 'KitMarquee', 'KitTabs', 'KitAccordion']),
    )
  })

  it('draws a carousel track with the slides in view as CSS variables', () => {
    const html = draw('KitCarousel', { content: slot('a', 'b'), perView: 4, gap: 24 })
    expect(html).toContain('data-kit-carousel')
    expect(html).toContain('--kit-per:4')
    expect(html).toContain('--kit-gap:1.5rem')
    expect(html).toContain('snap-x')
  })

  it('draws a marquee twice on the page and once in the editor', () => {
    expect(draw('KitMarquee', { content: slot('logo') }).match(/logo/g)).toHaveLength(2)
    expect(draw('KitMarquee', { ...editing, content: slot('logo') }).match(/logo/g)).toHaveLength(1)
  })

  it('keeps the marquee one cut-off row in the editor, as on the page', () => {
    const html = draw('KitMarquee', { ...editing, content: slot('logo') })
    expect(html).toContain('data-kit-row')
    expect(html).toContain('overflow-x-auto')
    expect(html).not.toContain('flex-wrap')
  })

  it('names the tab buttons after the Tab blocks and shows the first tab first', async () => {
    const resolve = components().KitTabs?.resolveData as (d: unknown, p: unknown) => unknown
    const resolved = (await resolve(
      {
        props: {
          content: [
            { type: 'KitTab', props: { label: 'Mice' } },
            { type: 'KitTab', props: { label: '' } },
          ],
        },
      },
      {},
    )) as { props: { labels: string[] } }
    expect(resolved.props.labels).toEqual(['Mice', 'Tab 2'])
    const html = draw('KitTabs', { labels: ['Mice', 'Pads'], content: slot('one', 'two') })
    expect(html).toContain('role="tablist"')
    expect(html).toContain('>Pads</button>')
    expect(html).toContain('[&amp;&gt;*:not(:first-child)]:hidden')
  })

  it('keeps a joined bar of tabs in a box that scrolls, beside the heading when asked', () => {
    const tabs = (props: Record<string, unknown>) =>
      draw('KitTabs', { labels: ['A', 'B'], content: slot('one', 'two'), ...props })
    const joined = tabs({ look: 'joined', beside: true })
    expect(joined).toContain('data-tabs-bar')
    expect(joined).toContain('lg:absolute')
    expect(tabs({})).not.toContain('data-tabs-bar')
    expect(tabs({})).not.toContain('lg:absolute')
  })

  it('keeps accordion rows open in the editor and closed on the page unless set', () => {
    expect(draw('KitAccordionItem', { content: slot('x') })).not.toContain(' open=""')
    expect(draw('KitAccordionItem', { ...editing, content: slot('x') })).toContain(' open=""')
    expect(draw('KitAccordionItem', { open: true, content: slot('x') })).toContain(' open=""')
  })
})

describe('kit section', () => {
  it('is a page section on a colour scheme, never offered inside a group', () => {
    expect(BLOCKS_IN_GROUPS).not.toContain('KitSection')
    const html = draw('KitSection', { content: slot('inside'), scheme: 'scheme-2' })
    expect(html).toContain('class="color-scheme-2"')
    expect(html).toContain('--background:var(--color-bg)')
    expect(html).toContain('data-slot="kit-section"')
    expect(html).toContain('inside')
    expect(draw('KitSection', { content: slot('x'), scheme: 'bad id!' })).not.toContain('color-bad')
  })
})
