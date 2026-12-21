import { describe, expect, it } from 'vitest'
import { sizedCopy } from './sized-copy'

/** SOURCE OF TRUTH KEYWORDS: sized copy tests — WHAT: which file a video's poster names / WHY: it may only ever name a copy that exists. */

const copy = (w: number) => ({ avif: `a-w${w}.avif`, webp: `a-w${w}.webp` })
const image = (...widths: number[]) => ({
  url: 'a.png',
  variants: Object.fromEntries(widths.map((w) => [String(w), copy(w)])),
})

describe('sizedCopy', () => {
  it('takes the smallest copy that is wide enough', () => {
    expect(sizedCopy(image(320, 1280, 1920, 2560), 1920)).toBe('a-w1920.webp')
    expect(sizedCopy(image(320, 2560), 1920)).toBe('a-w2560.webp')
  })

  it('takes the widest when none is', () => {
    expect(sizedCopy(image(320, 640), 1920)).toBe('a-w640.webp')
  })

  it('leaves a picture without copies alone', () => {
    expect(sizedCopy({ url: 'a.png' }, 1920)).toBe('a.png')
    expect(sizedCopy({ url: 'a.png', variants: null }, 1920)).toBe('a.png')
    expect(sizedCopy(undefined, 1920)).toBe('')
  })
})
