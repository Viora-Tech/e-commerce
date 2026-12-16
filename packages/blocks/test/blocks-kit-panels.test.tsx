import type { ComponentConfig } from '@puckeditor/core'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import KitPanel from '../src/components/blocks-kit/kit-panel'
import KitPanels from '../src/components/blocks-kit/kit-panels'
import { PANELS } from '../src/components/blocks-kit/kit-panels-styles'
import { sectionLayout } from '../src/components/blocks-theme/blocks-theme-styles'
import { createBlocksConfig } from '../src/puck-config'
import { BLOCKS_IN_GROUPS } from '../src/sections/blocks-theme'

type Components = Record<string, ComponentConfig | undefined>
const components = () => createBlocksConfig(async () => []).components as unknown as Components
const slot = (html: string) => (p?: { className?: string }) => (
  // biome-ignore lint/security/noDangerouslySetInnerHtml: fixed test markup
  <div className={p?.className} dangerouslySetInnerHTML={{ __html: html }} />
)

describe('Expanding panels', () => {
  it('holds only Panels, and a Panel only goes inside it', () => {
    const panels = components().KitPanels
    if (!panels) throw new Error('no KitPanels')
    const allow = (panels.fields as Record<string, { allow?: string[] }>).content?.allow
    expect(allow).toEqual(['KitPanel'])
    expect(BLOCKS_IN_GROUPS).toContain('KitPanels')
    expect(BLOCKS_IN_GROUPS).not.toContain('KitPanel')
    expect(panels.defaultProps?.content).toHaveLength(3)
  })

  it('sets the row size as variables and opens a panel by CSS alone', () => {
    const html = renderToStaticMarkup(
      <KitPanels
        content={slot('<a></a><a></a>')}
        minHeight={520}
        maxHeight={680}
        phoneHeight={170}
        gap={12}
        grow={3.2}
      />,
    )
    expect(html).toContain('--kp-height:clamp(32.5rem, 46vw, 42.5rem)')
    expect(html).toContain('--kp-phone:10.625rem')
    expect(html).toContain('--kp-grow:3.2')
    expect(PANELS.row).toContain('md:[&>*:hover]:grow-(--kp-grow)')
    expect(PANELS.row).toContain('[writing-mode:vertical-rl]')
  })

  it('draws a panel as one link with its picture, shade and white words', () => {
    const html = renderToStaticMarkup(
      <KitPanel
        id="p1"
        content={slot('<h3>Mice</h3>')}
        image={{ url: '/media/mice.jpg', alt: '' }}
        link="/collections/mice"
        shade
        justify="between"
        padding={24}
        gap={8}
      />,
    )
    expect(html).toMatch(/^<a data-block-id="p1" href="\/collections\/mice"/)
    expect(html).toContain('src="/media/mice.jpg"')
    expect(html).toContain('--foreground:#ffffff')
    expect(html).toContain('padding:1.5rem')
    expect(html).toContain('justify-between')
    const unsafe = renderToStaticMarkup(
      <KitPanel
        content={slot('')}
        image={{ url: 'javascript:alert(1)' }}
        link="javascript:alert(1)"
        shade={false}
        justify="end"
        padding={0}
        gap={0}
      />,
    )
    expect(unsafe).not.toContain('javascript')
    expect(unsafe).toMatch(/^<div/)
  })

  it('gives a section the wide page box only when asked', () => {
    expect(sectionLayout({}).outer.className).toContain('max-w-[90rem] px-5')
    expect(sectionLayout({ contentWidth: 'wide' }).outer.className).toContain(
      'px-(--bk-wide-sides,clamp(1.25rem,2.5vw,2.5rem))',
    )
  })

  it('takes the big look only when asked, with a lower row', () => {
    const row = { minHeight: 416, maxHeight: 608, phoneHeight: 140, gap: 12, grow: 3.2 }
    expect(renderToStaticMarkup(<KitPanels content={slot('')} {...row} />)).not.toContain(
      'data-panels-big',
    )
    const big = renderToStaticMarkup(<KitPanels content={slot('')} {...row} big />)
    expect(big).toContain('data-panels-big=""')
    expect(big).toContain('40vw')
  })
})
