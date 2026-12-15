import { describe, expect, it } from 'vitest'
import { backgroundOf, backgroundPatch, perScreen } from './customize-section-box'

describe("a Blocks section's background and padding", () => {
  it('reads one saved number as the same padding on every screen', () => {
    expect(perScreen(64)).toEqual({ mobile: 64, tablet: 64, desktop: 64 })
    expect(perScreen({ mobile: 16 })).toEqual({ mobile: 16, tablet: 16, desktop: 16 })
    expect(perScreen(undefined)).toEqual({ mobile: 0, tablet: 0, desktop: 0 })
  })

  it('keeps the other colours, and clears the place an older footer kept its background', () => {
    const footer = { background: '#111111', colours: { background: '', text: '#FFFFFF' } }
    expect(backgroundOf(footer).colour).toBe('#111111')
    expect(backgroundPatch(footer, { backgroundColor: '' })).toEqual({
      background: '',
      colours: { background: '', text: '#FFFFFF' },
    })
  })

  it('saves a picture and its overlay on the section, leaving the colour alone', () => {
    const image = { url: '/desk.webp', alt: 'Desk' }
    expect(backgroundPatch({}, { backgroundImage: image, overlayOpacity: 30 })).toEqual({
      backgroundImage: image,
      overlay: 30,
    })
  })
})
