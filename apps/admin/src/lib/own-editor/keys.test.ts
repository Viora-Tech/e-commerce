import { createEditor, loadParts } from '@commerce/editor-core'
import { describe, expect, it } from 'vitest'
import { keyAction } from './keys'

const page = () =>
  createEditor(
    loadParts({
      header: { root: { props: {} }, content: [{ type: 'Header', props: { id: 'Header-1' } }] },
      main: {
        root: { props: {} },
        content: [
          {
            type: 'Group',
            props: {
              id: 'Group-1',
              content: [{ type: 'Text', props: { id: 'Text-1', text: 'Hi' } }],
            },
          },
        ],
      },
    }),
  )

const press = (
  key: string,
  mods: Partial<Record<'ctrl' | 'meta' | 'shift' | 'alt', boolean>> = {},
) => ({
  key,
  ctrlKey: mods.ctrl ?? false,
  metaKey: mods.meta ?? false,
  shiftKey: mods.shift ?? false,
  altKey: mods.alt ?? false,
  target: null,
})

/** The node id of a saved id (the editor's ids are its own). */
const idOf = (editor: ReturnType<typeof page>, sid: string) =>
  Object.values(editor.doc.nodes).find((n) => n.sid === sid)?.id ?? ''

describe('keyAction', () => {
  it('Ctrl/Cmd+Z undoes, with Shift (or Y) redoes, S saves, K opens the command bar', () => {
    const editor = page()
    const text = idOf(editor, 'Text-1')
    editor.setSetting(text, 'text', 'Hello')
    const undo = keyAction(press('z', { ctrl: true }), editor)
    expect(typeof undo).toBe('function')
    ;(undo as () => void)()
    expect(editor.node(text)?.props.text).toBe('Hi')
    ;(keyAction(press('Z', { meta: true, shift: true }), editor) as () => void)()
    expect(editor.node(text)?.props.text).toBe('Hello')
    expect(typeof keyAction(press('y', { ctrl: true }), editor)).toBe('function')
    expect(keyAction(press('s', { meta: true }), editor)).toBe('save')
    expect(keyAction(press('k', { ctrl: true }), editor)).toBe('command')
    expect(keyAction(press('j', { ctrl: true }), editor)).toBeNull()
  })

  it('Delete removes the selected block, never a one-of-a-kind section', () => {
    const editor = page()
    expect(keyAction(press('Delete'), editor)).toBeNull()
    editor.select(idOf(editor, 'Header-1'))
    expect(keyAction(press('Delete'), editor)).toBeNull()
    const text = idOf(editor, 'Text-1')
    editor.select(text)
    ;(keyAction(press('Backspace'), editor) as () => void)()
    expect(editor.node(text)).toBeUndefined()
  })

  it('Escape picks the parent block, then nothing', () => {
    const editor = page()
    editor.select(idOf(editor, 'Text-1'))
    ;(keyAction(press('Escape'), editor) as () => void)()
    expect(editor.store.get().selected).toBe(idOf(editor, 'Group-1'))
    ;(keyAction(press('Escape'), editor) as () => void)()
    expect(editor.store.get().selected).toBeNull()
  })

  it('leaves Alt combinations alone', () => {
    const editor = page()
    editor.select(idOf(editor, 'Text-1'))
    expect(keyAction(press('Delete', { alt: true }), editor)).toBeNull()
  })
})
