import { createEditor, loadParts } from '@commerce/editor-core'
import { describe, expect, it } from 'vitest'
import { nodeOfSaved, ownSelectedBlockApi, selectedStored } from './selected-api'

const page = () =>
  createEditor(
    loadParts({
      main: {
        root: { props: {} },
        content: [
          {
            type: 'Group',
            props: {
              id: 'Group-1',
              gap: 2,
              content: [{ type: 'Text', props: { id: 'Text-1', text: 'Hi' } }],
            },
          },
          { type: 'Text', props: { id: 'Text-2', text: 'Bye' } },
        ],
      },
    }),
  )

const apiFor = (editor: ReturnType<typeof page>, sid: string) => {
  const id = nodeOfSaved(editor, sid)
  editor.select(id)
  return ownSelectedBlockApi(editor, {}, id, selectedStored(editor, id))
}

describe('ownSelectedBlockApi', () => {
  it('reads the selected block as saved, the same object until a change', () => {
    const editor = page()
    const id = nodeOfSaved(editor, 'Group-1')
    const first = selectedStored(editor, id)
    expect(first?.props.content).toHaveLength(1)
    expect(selectedStored(editor, id)).toBe(first)
    editor.setSettings(id as string, { gap: 3 })
    expect(selectedStored(editor, id)).not.toBe(first)
  })

  it('patches settings in one undo step and never the id or a block list', () => {
    const editor = page()
    apiFor(editor, 'Group-1').patch({ gap: 4, id: 'x', content: [] })
    const group = editor.node(nodeOfSaved(editor, 'Group-1') as string)
    expect(group?.props.gap).toBe(4)
    expect(group?.slots.content).toHaveLength(1)
    editor.undo()
    expect(editor.node(nodeOfSaved(editor, 'Group-1') as string)?.props.gap).toBe(2)
  })

  it('patches and opens a block inside by its saved id', () => {
    const editor = page()
    const api = apiFor(editor, 'Group-1')
    api.patchBlock('Text-1', { text: 'Hello' })
    expect(editor.node(nodeOfSaved(editor, 'Text-1') as string)?.props.text).toBe('Hello')
    api.openBlock('Text-1')
    expect(editor.store.get().selected).toBe(nodeOfSaved(editor, 'Text-1'))
  })

  it('replaces the selected block in place', () => {
    const editor = page()
    const api = apiFor(editor, 'Text-2')
    api.replaceSelected({ type: 'Text', props: { id: 'Text-2', text: 'New' } } as never)
    const main = editor.node(editor.doc.parts.main as string)
    const last = editor.node(main?.slots.content?.[1] as string)
    expect(last?.props.text).toBe('New')
    expect(editor.store.get().selected).toBe(last?.id)
  })

  it('adds a section after the selected one and applies a page-wide change', () => {
    const editor = page()
    const api = apiFor(editor, 'Text-1')
    api.addSection({ type: 'Text', props: { id: 'Text', text: 'Added' } } as never)
    const ids = editor.node(editor.doc.parts.main as string)?.slots.content ?? []
    expect(ids).toHaveLength(3)
    expect(editor.node(ids[1] as string)?.props.text).toBe('Added')
    const again = apiFor(editor, 'Text-2')
    again.setDoc((doc) => ({
      ...doc,
      content: doc.content.map((s) =>
        s.props.id === 'Text-2' ? { ...s, props: { ...s.props, text: 'Changed' } } : s,
      ),
    }))
    expect(editor.node(nodeOfSaved(editor, 'Text-2') as string)?.props.text).toBe('Changed')
    expect(editor.store.get().selected).toBe(nodeOfSaved(editor, 'Text-2'))
  })
})
