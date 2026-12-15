import type { ReactElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import KitSection, { type KitSectionProps } from '../src/components/blocks-kit/kit-section'
import BlocksGrid from '../src/components/blocks-theme/blocks-grid'
import BlocksGroup from '../src/components/blocks-theme/blocks-group'
import BlocksHeading from '../src/components/blocks-theme/blocks-heading'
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
