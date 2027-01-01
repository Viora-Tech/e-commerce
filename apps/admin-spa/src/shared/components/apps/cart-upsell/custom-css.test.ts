import { describe, expect, it } from 'vitest'
import { looksLikeText } from './custom-css'

describe('Custom CSS box holding text (owner, 12 Dec 2026)', () => {
  it('warns for plain words', () => {
    expect(looksLikeText("Don't Sleep On It, Shop Now!")).toBe(true)
  })
  it('stays quiet for CSS or an empty box', () => {
    expect(looksLikeText('.cu-drawer h2 { color: red }')).toBe(false)
    expect(looksLikeText('')).toBe(false)
    expect(looksLikeText('   \n')).toBe(false)
  })
})
