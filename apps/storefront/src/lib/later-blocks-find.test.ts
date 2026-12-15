import { describe, expect, it } from 'vitest'
import { findBlocks } from './later-blocks-find'

const block = (id: string, props: Record<string, unknown> = {}) => ({
  type: 'Group',
  props: { id, ...props },
})

describe('findBlocks', () => {
  it('finds blocks in any slot, in page order', () => {
    const page = [
      block('a', { content: [block('a1'), block('a2', { items: [block('a3')] })] }),
      block('b'),
    ]
    expect(findBlocks(page, new Set(['b', 'a3'])).map((b) => b.props.id)).toEqual(['a3', 'b'])
  })

  it('finds nothing hidden, or inside something hidden', () => {
    const page = [
      block('a', { _hidden: true, content: [block('a1')] }),
      block('b', { content: [block('b1', { _hidden: true })] }),
    ]
    expect(findBlocks(page, new Set(['a', 'a1', 'b1']))).toEqual([])
  })
})
