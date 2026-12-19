/** SOURCE OF TRUTH: tests for filling the cart's suggestions — WHAT: order, sold out products skipped, later sources read only when needed, and the cap / WHY: the drawer must not come up short behind sold out products, nor read the whole shop */
import { describe, expect, it } from 'vitest'
import { fillBuyable, MAX_CHECKED } from './fill-buyable'

const ids = (prefix: string, n: number) => Array.from({ length: n }, (_, i) => `${prefix}${i}`)

/** Runs over these sources; `gone` ids cannot be bought. */
async function fill(sources: string[][], gone: (id: string) => boolean, need = 3, skip?: string[]) {
  const read: number[] = []
  const checked: string[][] = []
  async function* from() {
    for (const [i, s] of sources.entries()) {
      read.push(i)
      yield s
    }
  }
  const out = await fillBuyable(
    from(),
    async (batch) => {
      checked.push(batch)
      return batch.filter((id) => !gone(id))
    },
    need,
    new Set(skip),
  )
  return { out, read, checked }
}

describe('fillBuyable', () => {
  it('keeps the order, each id once, without the cart’s own', async () => {
    const r = await fill([['a', 'b'], ['b', 'c', 'mine'], ['d']], () => false, 4, ['mine'])
    expect(r.out).toEqual(['a', 'b', 'c', 'd'])
    expect(r.checked).toHaveLength(1)
  })

  it('fills from later sources when the first are sold out', async () => {
    const r = await fill([ids('gone', 30), ids('gone-too', 5), ['x', 'y']], (id) =>
      id.startsWith('gone'),
    )
    expect(r.out).toEqual(['x', 'y'])
  })

  it('reads no further than it needs', async () => {
    const r = await fill([ids('a', 12), ids('b', 12), ids('c', 12)], () => false)
    expect(r.out).toEqual(['a0', 'a1', 'a2'])
    expect(r.read).toEqual([0])
    expect(r.checked).toHaveLength(1)
  })

  it('stops at the cap in a shop where nothing is left', async () => {
    const r = await fill([ids('a', 500)], () => true)
    expect(r.out).toEqual([])
    expect(r.checked.flat()).toHaveLength(MAX_CHECKED)
  })
})
