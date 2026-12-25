import { createEditor, type EditorNode, loadParts } from '@commerce/editor-core'
import { describe, expect, it } from 'vitest'
import { movedInList, rowLabel, rowName } from './layers'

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

describe('rowLabel', () => {
  const editor = createEditor(
    loadParts({
      main: {
        root: { props: {} },
        content: [
          {
            type: 'BlocksGroup',
            props: {
              id: 'Group-1',
              heading: 'Brand story',
              content: [
                { type: 'BlocksHeading', props: { id: 'H-1', text: 'The Glasspad Lab' } },
                { type: 'BlocksText', props: { id: 'T-1', text: '<p>Get <b>drops</b> first</p>' } },
                { type: 'BlocksSlide', props: { id: 'S-1', content: [] } },
                { type: 'BlocksSlide', props: { id: 'S-2', content: [] } },
              ],
            },
          },
        ],
      },
    }),
  )
  const idOf = (sid: string) => Object.values(editor.doc.nodes).find((n) => n.sid === sid)?.id ?? ''
  const label = (sid: string) => rowLabel(editor.doc, idOf(sid), (t) => t.replace(/^Blocks/, ''))

  it('names a nested block with its own words, as the Puck editor does', () => {
    expect(label('H-1')).toEqual({ name: 'Heading', detail: 'The Glasspad Lab' })
    expect(label('T-1')).toEqual({ name: 'Text', detail: 'Get drops first' })
  })

  it('numbers an empty slide by its place and keeps a section to its name', () => {
    expect(label('S-2')).toEqual({ name: 'Slide 4', detail: null })
    expect(label('Group-1')).toEqual({ name: 'Group', detail: null })
  })
})
