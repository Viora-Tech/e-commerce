import { describe, expect, it } from 'vitest'
import { isReturnsHref, returnsLinkShown } from './returns-link'

describe('"Return or claim" link', () => {
  it('shows only while returns are on online and the link is not hidden', () => {
    expect(returnsLinkShown({ enabled: true })).toBe(true)
    expect(returnsLinkShown({ enabled: true, showLink: false })).toBe(false)
    expect(returnsLinkShown({ enabled: false })).toBe(false)
    // Nothing saved yet: the defaults (returns on, link shown).
    expect(returnsLinkShown(null)).toBe(true)
  })

  it('knows a link to the returns page', () => {
    expect(isReturnsHref('/returns')).toBe(true)
    expect(isReturnsHref(' /returns?order=42')).toBe(true)
    expect(isReturnsHref('/returns-policy')).toBe(false)
    expect(isReturnsHref('/policies/refund-policy')).toBe(false)
  })
})
