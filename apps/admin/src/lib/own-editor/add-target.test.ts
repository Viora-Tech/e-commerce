import { createEditor, loadParts } from '@commerce/editor-core'
import { describe, expect, it } from 'vitest'
import { addTarget } from './add-target'

const page = () =>
  createEditor(
    loadParts({
      header: { root: { props: {} }, content: [{ type: 'Header', props: { id: 'Header-1' } }] },
      main: {
        root: { props: {} },
        content: [
          {
            type: 'Group',
            props: { id: 'Group-1', content: [{ type: 'Text', props: { id: 'Text-1' } }] },
          },
          { type: 'Text', props: { id: 'Text-2' } },
        ],
      },
    }),
  )

const idOf = (editor: ReturnType<typeof page>, sid: string) =>
  Object.values(editor.doc.nodes).find((n) => n.sid === sid)?.id ?? null

describe('addTarget', () => {
  it('adds at the end of the page with no section', () => {
    const editor = page()
    expect(addTarget(editor.doc, null, false)).toEqual({
      root: editor.doc.parts.main,
      part: 'main',
      slot: 'content',
      index: 2,
    })
  })

  it('adds before or after a section', () => {
    const editor = page()
    const group = idOf(editor, 'Group-1')
    expect(addTarget(editor.doc, group, true)?.index).toBe(0)
    expect(addTarget(editor.doc, group, false)?.index).toBe(1)
    expect(addTarget(editor.doc, idOf(editor, 'Header-1'), false)?.part).toBe('header')
  })

  it('counts a block inside a section as its section', () => {
    const editor = page()
    const target = addTarget(editor.doc, idOf(editor, 'Text-1'), false)
    expect(target).toMatchObject({ part: 'main', index: 1 })
  })
})
