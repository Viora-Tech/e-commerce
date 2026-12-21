/** SOURCE OF TRUTH: review photo copies — WHAT: the storefront draws a review photo from its sized WebP copy, never the phone's original; HOW: pure tests, no database. */
import { describe, expect, it } from 'vitest'
import { photoCopy, photoSrcSet } from './reviews'

const photo = {
  url: 'https://cdn.example/r-original.jpg',
  variants: {
    '1280': { avif: 'r-1280.avif', webp: 'r-1280.webp' },
    '320': { avif: 'r-320.avif', webp: 'r-320.webp' },
    '640': { avif: 'r-640.avif', webp: 'r-640.webp' },
  },
}

describe('photoCopy', () => {
  it('picks the smallest copy at least that wide', () => {
    expect(photoCopy(photo, 300)).toBe('r-320.webp')
    expect(photoCopy(photo, 640)).toBe('r-640.webp')
    expect(photoCopy(photo, 900)).toBe('r-1280.webp')
  })

  it('takes the largest copy past every copy, the original only without copies', () => {
    expect(photoCopy(photo, 4000)).toBe('r-1280.webp')
    expect(photoCopy({ url: photo.url, variants: null }, 640)).toBe(photo.url)
  })
})

describe('photoSrcSet', () => {
  const files = (w: number) => ({ avif: `p-w${w}.avif`, webp: `p-w${w}.webp` })

  it('lists the copies up to the one opened large', () => {
    const variants = { '1920': files(1920), '320': files(320), '1280': files(1280) }
    expect(photoSrcSet({ url: 'p.jpg', variants }, 1280)).toBe(
      'p-w320.webp 320w, p-w1280.webp 1280w',
    )
  })

  it('is nothing for a photo without copies', () => {
    expect(photoSrcSet({ url: 'p.jpg', variants: null }, 1280)).toBeUndefined()
  })
})
