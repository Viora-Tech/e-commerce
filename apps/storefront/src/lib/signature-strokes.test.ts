import { type Signature, SignatureSchema } from '@commerce/core/contracts'
import { describe, expect, it } from 'vitest'
import { addPoint, startStroke } from './signature-strokes'

describe('drawing a signature', () => {
  it('keeps whole points inside the box and skips the ones that add nothing', () => {
    let s = startStroke([], [-20, 10.4])
    s = addPoint(s, [1, 11])
    s = addPoint(s, [700, 260])
    expect(s).toEqual([
      [
        [0, 10],
        [600, 200],
      ],
    ])
  })

  it('ignores a move with no stroke started', () => {
    expect(addPoint([], [5, 5])).toEqual([])
  })

  it('never grows past what is accepted, however long someone scribbles', () => {
    let s: Signature = []
    for (let stroke = 0; stroke < 80; stroke++) {
      s = startStroke(s, [0, 0])
      for (let i = 1; i < 900; i++) s = addPoint(s, [(i * 7) % 600, (i * 5) % 200])
    }
    expect(SignatureSchema.safeParse(s).success).toBe(true)
  })
})
