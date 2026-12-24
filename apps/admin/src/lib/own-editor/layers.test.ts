import type { EditorNode } from '@commerce/editor-core'
import { describe, expect, it } from 'vitest'
import { movedInList, rowName } from './layers'

const node = (over: Partial<EditorNode>): EditorNode => ({
  id: 'n',
  sid: 'Hero-1',
  type: 'Hero',
  shape: 'puck',
  parent: 'root:main',
  slot: 'content',
  props: {},
  keys: [],
  wrap: [],
  extra: null,
  slots: {},
  ...over,
})

describe('movedInList', () => {
  const list = ['a', 'b', 'c', 'd']

  it('finds a row dragged down, with its index in the new list', () => {
    expect(movedInList(list, ['b', 'c', 'a', 'd'])).toEqual({ id: 'a', index: 2 })
    expect(movedInList(list, ['b', 'c', 'd', 'a'])).toEqual({ id: 'a', index: 3 })
  })

  it('finds a row dragged up', () => {
    expect(movedInList(list, ['c', 'a', 'b', 'd'])).toEqual({ id: 'c', index: 0 })
    expect(movedInList(list, ['a', 'd', 'b', 'c'])).toEqual({ id: 'd', index: 1 })
  })

  it('a swap of neighbours moves the first one down', () => {
    expect(movedInList(list, ['b', 'a', 'c', 'd'])).toEqual({ id: 'a', index: 1 })
  })

  it('the same order is no move', () => {
    expect(movedInList(list, [...list])).toBeNull()
  })

  it('applying the move to the old list gives the new list', () => {
    const after = ['d', 'a', 'b', 'c']
    const move = movedInList(list, after)
    const without = list.filter((id) => id !== move?.id)
    without.splice(move?.index ?? 0, 0, move?.id ?? '')
    expect(without).toEqual(after)
  })
})

describe('rowName', () => {
  const labelOf = (type: string) => `${type} label`

  it("uses the merchant's own name first, trimmed", () => {
    expect(rowName(node({ props: { _name: '  Sale banner ' } }), labelOf)).toBe('Sale banner')
  })

  it("falls back to the type's label, and to an imported block's heading", () => {
    expect(rowName(node({ props: { _name: '   ' } }), labelOf)).toBe('Hero label')
    expect(
      rowName(node({ shape: 'liquid', type: 'slide', props: { heading: 'Big' } }), labelOf),
    ).toBe('Big')
    expect(rowName(undefined, labelOf)).toBe('')
  })
})
