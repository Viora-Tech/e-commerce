import { describe, expect, it } from 'vitest'
import { designFrameHref } from './liquid-design-links'

const here = 'https://shop.test/?theme-preview=t&theme-design-mode=1'

describe('designFrameHref', () => {
  it('keeps the preview on for a store link', () => {
    const to = designFrameHref('/products/x?view=alt', here, 'tok')
    expect(to).toBe('https://shop.test/products/x?view=alt&theme-preview=tok&theme-design-mode=1')
  })

  it('refuses other sites, checkout, the account and script links', () => {
    expect(designFrameHref('https://elsewhere.test/', here, 't')).toBeNull()
    expect(designFrameHref('/checkout', here, 't')).toBeNull()
    expect(designFrameHref('/account/login', here, 't')).toBeNull()
    expect(designFrameHref('javascript:void(0)', here, 't')).toBeNull()
  })

  it('leaves a same-page anchor to the browser', () => {
    expect(designFrameHref('/?theme-preview=t&theme-design-mode=1#reviews', here, 't')).toBeNull()
  })
})
