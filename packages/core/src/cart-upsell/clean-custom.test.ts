import { describe, expect, it } from 'vitest'
import { cleanCustomHtml } from './clean-custom'
import { defaultCartDrawerConfig } from './schemas'

describe('cleanCustomHtml', () => {
  it('strips scripts and handlers from the custom HTML', () => {
    const c = defaultCartDrawerConfig()
    const dirty = {
      ...c,
      custom: { ...c.custom, html: '<p onclick="x()">Hi</p><script>alert(1)</script>' },
    }
    const out = cleanCustomHtml(dirty).custom.html
    expect(out).toContain('Hi')
    expect(out).not.toContain('script')
    expect(out).not.toContain('onclick')
  })

  it('leaves a config without custom HTML as it is', () => {
    const c = defaultCartDrawerConfig()
    expect(cleanCustomHtml(c)).toBe(c)
  })
})
