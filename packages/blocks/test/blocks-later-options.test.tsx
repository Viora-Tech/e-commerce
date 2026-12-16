import type { ReactElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import KitHeadline from '../src/components/blocks-kit/kit-headline'
import KitPostCard from '../src/components/blocks-kit/kit-post-card'
import KitSection, { type KitSectionProps } from '../src/components/blocks-kit/kit-section'
import KitTabsHeading from '../src/components/blocks-kit/kit-tabs-heading'
import BlocksButton from '../src/components/blocks-theme/blocks-button'
import BlocksGrid from '../src/components/blocks-theme/blocks-grid'
import BlocksGroup from '../src/components/blocks-theme/blocks-group'
import BlocksHeading from '../src/components/blocks-theme/blocks-heading'
import BlocksIcon from '../src/components/blocks-theme/blocks-icon'
import BlocksImage from '../src/components/blocks-theme/blocks-image'

const draw = (node: ReactElement) => renderToStaticMarkup(node)
const content = ({ className }: { className?: string }) => <i className={className} />
const section = (props: Partial<KitSectionProps> = {}) =>
  draw(<KitSection content={content} scheme="" wash={0} minHeight="none" {...(props as object)} />)
const image = { url: '/logo.png', alt: 'Logo' }

/** Options added for the Waimers conversion: off means the markup of a page saved before them. */
describe('options added later', () => {
  it('draws a logo at one height with its own width, grey until pointed at', () => {
    const logo = draw(<BlocksImage image={image} height={28} quiet />)
    expect(logo).toContain('--bk-image-height:1.75rem')
    expect(logo).toContain('grayscale')
    expect(logo).not.toContain(' w-full')
    const plain = draw(<BlocksImage image={image} />)
    expect(plain).toContain(' w-full')
    expect(plain).not.toMatch(/--bk-image-height|grayscale|style=/)
  })

  it('parts the cells of a grid with hairlines and softens the rest', () => {
    const lined = draw(<BlocksGrid content={content} lines dimOthers />)
    expect(lined).toContain('overflow-hidden')
    expect(lined).toContain('opacity-45')
    expect(draw(<BlocksGrid content={content} />)).not.toMatch(/overflow-hidden|opacity-45/)
  })

  it('centres a group on a phone only when asked', () => {
    expect(draw(<BlocksGroup content={content} phoneCenter />)).toContain('max-md:text-center')
    expect(draw(<BlocksGroup content={content} />)).not.toContain('max-md:')
  })

  it('rounds the top of a section and capitals in a heading only when asked', () => {
    expect(section({ crest: true })).toContain('rounded-t-')
    expect(section()).not.toContain('rounded-t-')
    expect(draw(<BlocksHeading text="Pulsar" size="h4" caps />)).toContain('uppercase!')
    expect(draw(<BlocksHeading text="Pulsar" size="h4" />)).not.toContain('uppercase')
  })
})

describe('the Waimers base look', () => {
  it('paints a group as a card or a panel, with a light in it, only when asked', () => {
    const card = draw(<BlocksGroup content={content} surface="card" glow="right" />)
    expect(card).toContain('bg-(--muted)')
    expect(card).toContain('radial-gradient')
    expect(card).toContain('border-radius:calc(var(--radius) * 1.5)')
    expect(draw(<BlocksGroup content={content} surface="panel" />)).toContain('* 2)')
    // Its own corners win.
    expect(draw(<BlocksGroup content={content} surface="card" radius="8" />)).toContain(
      'border-radius:0.5rem',
    )
    const plain = draw(<BlocksGroup content={content} />)
    expect(draw(<BlocksGroup content={content} surface="none" glow="none" />)).toBe(plain)
    expect(plain).not.toMatch(/bg-\(--muted\)|radial-gradient|border-radius/)
  })

  it('wears the surface of its own scheme, not the page colour', () => {
    const html = draw(<BlocksGroup content={content} surface="card" scheme="scheme-4" />)
    expect(html).toContain('color-scheme-4')
    expect(html).not.toContain('bg-(--background)')
  })

  it('sets a heading big and tight only when asked', () => {
    const plain = draw(<BlocksHeading text="Pick your gear" size="h2" />)
    expect(plain).not.toContain('clamp(')
    const tight = draw(<BlocksHeading text="Pick your gear" size="h2" look="tight" />)
    expect(tight).toContain('tracking-[-0.03em]!')
    expect(tight).toContain('<h2')
    // A paragraph has no big look.
    expect(draw(<BlocksHeading text="x" size="p" look="tight" />)).not.toContain('tracking')
  })

  it('draws the raised and quiet buttons 3rem tall', () => {
    for (const variant of ['raised', 'quiet'] as const) {
      const html = draw(<BlocksButton label="Shop" href="/" variant={variant} />)
      expect(html).toContain('h-12!')
    }
    expect(draw(<BlocksButton label="Shop" href="/" variant="default" />)).not.toContain('h-12!')
  })

  it('tints, tiles and insets only when asked', () => {
    const icon = draw(<BlocksIcon icon="truck" />)
    expect(icon).not.toMatch(/icon-tile|text-\(--primary\)/)
    const tile = draw(<BlocksIcon icon="truck" tile accent />)
    expect(tile).toContain('data-slot="icon-tile"')
    expect(tile).toContain('text-(--primary)')
    expect(draw(<KitPostCard content={content} />)).not.toContain('bg-(--muted)!')
    expect(draw(<KitPostCard content={content} raised />)).toContain('bg-(--muted)!')
  })

  it('sets a tabs heading and a headline big and tight only when asked', () => {
    const heading = draw(<KitTabsHeading text="Shop the range" />)
    expect(heading).toContain('text-center')
    expect(heading).not.toContain('clamp(')
    const left = draw(<KitTabsHeading text="Shop the range" look="tight" alignment="left" />)
    expect(left).toContain('text-left')
    expect(left).toContain('clamp(')
    expect(draw(<KitHeadline text="Find your [match]" words="" size="big" />)).toContain('2.5rem')
  })
})
