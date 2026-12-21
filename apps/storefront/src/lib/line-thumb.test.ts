import { describe, expect, it } from 'vitest'
import { lineThumb } from './line-thumb'

/** SOURCE OF TRUTH KEYWORDS: cart line picture tests — WHAT: the cart draws a small copy / WHY: a thumbnail was drawn from the original photo. */

const files = (w: number) => ({ avif: `a-w${w}.avif`, webp: `a-w${w}.webp` })

describe('lineThumb', () => {
  it('takes a small copy, sharp at three times its size', () => {
    const imageVariants = { '320': files(320), '640': files(640), '1280': files(1280) }
    expect(lineThumb({ imageUrl: 'a.png', imageVariants })).toBe('a-w640.webp')
  })

  it('keeps the picture itself without copies, and nothing without a picture', () => {
    expect(lineThumb({ imageUrl: 'a.png', imageVariants: null })).toBe('a.png')
    expect(lineThumb({ imageUrl: 'a.png' })).toBe('a.png')
    expect(lineThumb({ imageUrl: null })).toBeNull()
  })
})
