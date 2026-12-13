import { describe, expect, it } from 'vitest'
import { isDesignModeRequest } from './design-mode-request'

const base = { preview: true, param: true, inFrame: false, ownFetch: false }

describe('design mode request', () => {
  it("is on for the editor frame's page load", () => {
    expect(isDesignModeRequest({ ...base, inFrame: true })).toBe(true)
  })

  it('stays on when the frame redraws itself after a section is added (same-origin fetch)', () => {
    expect(isDesignModeRequest({ ...base, ownFetch: true })).toBe(true)
  })

  it('is off without a preview, without the flag, or for a plain top-level visit', () => {
    expect(isDesignModeRequest({ ...base, preview: false, inFrame: true })).toBe(false)
    expect(isDesignModeRequest({ ...base, param: false, ownFetch: true })).toBe(false)
    expect(isDesignModeRequest(base)).toBe(false)
  })
})
