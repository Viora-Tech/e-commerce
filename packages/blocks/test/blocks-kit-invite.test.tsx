import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import KitSection, { type KitSectionProps } from '../src/components/blocks-kit/kit-section'
import BlocksButton from '../src/components/blocks-theme/blocks-button'
import BlocksGrid from '../src/components/blocks-theme/blocks-grid'
import BlocksIcon from '../src/components/blocks-theme/blocks-icon'

const section = (props: Partial<KitSectionProps> = {}) =>
  renderToStaticMarkup(
    <KitSection
      content={() => <i />}
      scheme=""
      wash={50}
      minHeight="none"
      backdrop={{ url: '/bg.jpg', alt: '' }}
      {...props}
    />,
  )

describe('the pieces of a community invite', () => {
  it("washes the section's picture dark, or in the section's own colour when asked", () => {
    expect(section()).toContain('inset-0 bg-black')
    expect(section({ washTone: 'page' })).toContain('inset-0 bg-(--background)')
    expect(section({ washTone: 'page' })).not.toContain('bg-black')
  })

  it('draws stars only when asked, with or without a picture', () => {
    expect(section()).not.toContain('<canvas')
    expect(section({ stars: true })).toContain('<canvas')
    expect(section({ stars: true, backdrop: undefined })).toContain('<canvas')
  })

  it('opens a button in a new tab, and lights it, only when asked', () => {
    const base = { label: 'Join', href: 'https://example.com', variant: 'default' as const }
    const plain = renderToStaticMarkup(<BlocksButton {...base} />)
    expect(plain).not.toContain('target=')
    expect(plain).not.toContain('shadow-[')
    const lit = renderToStaticMarkup(<BlocksButton {...base} newTab glow />)
    expect(lit).toContain('target="_blank" rel="noopener noreferrer"')
    expect(lit).toContain('shadow-[')
  })

  it('puts an icon on a plate only when asked', () => {
    expect(renderToStaticMarkup(<BlocksIcon icon="discord" dot />)).not.toContain('icon-plate')
    expect(renderToStaticMarkup(<BlocksIcon icon="discord" plate dot />)).toContain('bg-[#1f9254]')
  })

  it('keeps one grid gap unless a phone gap is set', () => {
    const grid = (phoneGap?: number) =>
      renderToStaticMarkup(
        <BlocksGrid content={(p: object) => <i {...p} />} gap={32} phoneGap={phoneGap} />,
      )
    expect(grid()).toContain('--grid-gap:2rem')
    expect(grid()).not.toContain('phone-gap')
    expect(grid(24)).toContain('--grid-phone-gap:1.5rem')
  })
})
