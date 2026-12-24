import { describe, expect, it } from 'vitest'
import {
  createEditor,
  isDirty,
  isHidden,
  loadParts,
  loadTemplate,
  type StoredBlock,
  type TemplateData,
} from '../src'
import { fixture } from './helpers'

const small = (): TemplateData => ({
  root: { props: { title: 'Home' } },
  content: [
    {
      type: 'Group',
      props: {
        id: 'Group-1',
        gap: 8,
        content: [
          { type: 'Text', props: { id: 'Text-1', text: 'Hello' } },
          { type: 'Text', props: { id: 'Text-2', text: 'World' } },
        ],
      },
    },
    { type: 'Hero', props: { id: 'Hero-1', heading: 'Sale', items: [] } },
    {
      type: 'LiquidSection',
      props: {
        id: 'LiquidSection-faq',
        blocks: [
          { id: 'q_1', type: 'question', settings: { title: 'A?' } },
          { id: 'q_2', type: 'question', disabled: true, settings: { title: 'B?' } },
        ],
      },
    },
  ],
})

const setup = (data = small()) => {
  const original = JSON.stringify(data)
  const editor = createEditor(loadTemplate(data))
  const saved = () => JSON.stringify(editor.save().main)
  return { editor, original, saved }
}

const contentOf = (editor: ReturnType<typeof createEditor>) =>
  editor.save().main?.content as StoredBlock[]
const at = (editor: ReturnType<typeof createEditor>, i: number) =>
  contentOf(editor)[i] as StoredBlock

describe('editor operations', () => {
  it('sets a setting, and undo / redo bring back each state exactly', () => {
    const { editor, original, saved } = setup()
    editor.setSetting('Hero-1', 'heading', 'Big sale')
    expect(at(editor, 1).props.heading).toBe('Big sale')
    const after = saved()
    expect(editor.undo()).toBe(true)
    expect(saved()).toBe(original)
    expect(editor.redo()).toBe(true)
    expect(saved()).toBe(after)
    expect(editor.redo()).toBe(false)
  })

  it('typing in one field is one undo step until the field is sealed', () => {
    const { editor, original, saved } = setup()
    for (const text of ['S', 'Sa', 'Sal', 'Sale!']) editor.setSetting('Hero-1', 'heading', text)
    expect(editor.history.size).toBe(1)
    editor.history.seal()
    editor.setSetting('Hero-1', 'heading', 'Sale!!')
    expect(editor.history.size).toBe(2)
    // Another field never joins the step.
    editor.setSetting('Text-1', 'text', 'Hi')
    expect(editor.history.size).toBe(3)
    editor.undo()
    editor.undo()
    expect(at(editor, 1).props.heading).toBe('Sale!')
    editor.undo()
    expect(saved()).toBe(original)
  })

  it('selecting another block ends the typing step', () => {
    const { editor } = setup()
    editor.setSetting('Hero-1', 'heading', 'a')
    editor.select('Text-1')
    editor.setSetting('Hero-1', 'heading', 'ab')
    expect(editor.history.size).toBe(2)
  })

  it('adds sections and blocks with fresh ids in today’s style', () => {
    const { editor, original, saved } = setup()
    const hero = editor.insert('root:main', 'content', 0, {
      type: 'Hero',
      props: { heading: 'New' },
    })
    expect(editor.node(hero)?.sid).toMatch(/^Hero-[0-9a-f-]{36}$/)
    const q = editor.insert('LiquidSection-faq', 'blocks', 1, {
      type: 'question',
      props: { title: 'C?' },
    })
    expect(editor.node(q)?.sid).toMatch(/^question_[A-Za-z0-9]{6}$/)
    const faq = at(editor, 3).props.blocks as {
      id: string
      type: string
      settings: unknown
    }[]
    expect(faq.map((b) => b.type)).toEqual(['question', 'question', 'question'])
    expect(faq[1]).toEqual({ id: editor.node(q)?.sid, type: 'question', settings: { title: 'C?' } })
    // A list saved empty becomes a slot when the first block goes in, in the same key position.
    editor.insert('Hero-1', 'items', 0, { type: 'Text', props: { text: 'x' } })
    const heroProps = at(editor, 2).props as Record<string, unknown>
    expect(Object.keys(heroProps)).toEqual(['id', 'heading', 'items'])
    editor.undo()
    editor.undo()
    editor.undo()
    expect(saved()).toBe(original)
  })

  it('removes a block with everything inside it', () => {
    const { editor, original, saved } = setup()
    editor.select('Text-2')
    editor.remove('Group-1')
    expect(editor.node('Text-1')).toBeUndefined()
    expect(editor.store.get().selected).toBeNull()
    expect(contentOf(editor).map((s) => s.type)).toEqual(['Hero', 'LiquidSection'])
    editor.undo()
    expect(saved()).toBe(original)
  })

  it('moves within a list, between slots, and never into itself', () => {
    const { editor, original, saved } = setup()
    editor.move('Text-1', 'Group-1', 'content', 1)
    expect((at(editor, 0).props.content as StoredBlock[]).map((b) => b.props.id)).toEqual([
      'Text-2',
      'Text-1',
    ])
    editor.move('Text-1', 'root:main', 'content', 0)
    expect(contentOf(editor).map((s) => s.props.id)).toEqual([
      'Text-1',
      'Group-1',
      'Hero-1',
      'LiquidSection-faq',
    ])
    expect(editor.node('Text-1')?.parent).toBe('root:main')
    expect(() => editor.move('Group-1', 'Text-2', 'content', 0)).toThrow('inside itself')
    expect(() => editor.move('Group-1', 'Group-1', 'content', 0)).toThrow('inside itself')
    editor.undo()
    editor.undo()
    expect(saved()).toBe(original)
  })

  it('duplicates with every saved id inside made new', () => {
    const { editor, original, saved } = setup()
    const copy = editor.duplicate('Group-1')
    const sections = contentOf(editor)
    expect(sections.map((s) => s.type)).toEqual(['Group', 'Group', 'Hero', 'LiquidSection'])
    const kids = sections[1]?.props.content as StoredBlock[]
    expect(kids.map((k) => k.props.text)).toEqual(['Hello', 'World'])
    expect(kids.map((k) => k.props.id)).not.toContain('Text-1')
    expect(editor.node(copy)?.slots.content).toHaveLength(2)
    const faqCopy = editor.duplicate('LiquidSection-faq')
    const blocks = editor.node(faqCopy)?.slots.blocks ?? []
    expect(blocks.map((b) => editor.node(b)?.sid)).not.toContain('q_1')
    editor.undo()
    editor.undo()
    expect(saved()).toBe(original)
  })

  it('hides the way each kind is saved: _hidden, or disabled on a Liquid block', () => {
    const { editor, original, saved } = setup()
    editor.toggleHidden('Hero-1')
    expect(at(editor, 1).props._hidden).toBe(true)
    editor.toggleHidden('LiquidSection-faq/q_2')
    expect(isHidden(editor.node('LiquidSection-faq/q_2') as never)).toBe(false)
    expect('disabled' in ((at(editor, 2).props.blocks as object[])[1] ?? {})).toBe(false)
    editor.toggleHidden('Hero-1')
    // Shown again with no key, as it was saved.
    expect('_hidden' in (at(editor, 1).props ?? {})).toBe(false)
    editor.undo()
    editor.undo()
    editor.undo()
    expect(saved()).toBe(original)
  })

  it('changes a template’s own settings and refuses to treat slots or ids as settings', () => {
    const { editor } = setup()
    editor.setSetting('root:main', 'title', 'Start')
    expect(editor.save().main?.root.props?.title).toBe('Start')
    expect(() => editor.setSetting('Group-1', 'content', [])).toThrow('holds blocks')
    expect(() => editor.setSetting('Group-1', 'id', 'x')).toThrow('saved id')
    editor.setSettings('Hero-1', { heading: undefined, sub: 'x' })
    expect(at(editor, 1).props).toEqual({ id: 'Hero-1', items: [], sub: 'x' })
  })

  it('keeps at most 100 undo steps', () => {
    const { editor } = setup()
    for (let i = 0; i < 130; i++) editor.setSettings('Hero-1', { heading: `v${i}` })
    expect(editor.history.size).toBe(100)
    while (editor.undo());
    expect(at(editor, 1).props.heading).toBe('v29')
  })

  it('a new change clears redo, and dirty follows saves', () => {
    const { editor } = setup()
    editor.setSettings('Hero-1', { heading: 'a' })
    editor.undo()
    expect(editor.store.get().canRedo).toBe(true)
    editor.setSettings('Hero-1', { heading: 'b' })
    expect(editor.store.get().canRedo).toBe(false)
    const s = editor.store.get()
    expect(s.rev).not.toBe(s.savedRev)
    editor.markSaved()
    expect(editor.store.get().rev).toBe(editor.store.get().savedRev)
  })

  it('undoing back to the saved state is not a change; redo is again', () => {
    const { editor } = setup()
    const dirty = () => isDirty(editor.store.get())
    expect(dirty()).toBe(false)
    editor.setSetting('Hero-1', 'heading', 'a')
    editor.setSetting('Hero-1', 'heading', 'ab')
    expect(dirty()).toBe(true)
    editor.undo()
    expect(dirty()).toBe(false)
    editor.redo()
    expect(dirty()).toBe(true)
    editor.markSaved()
    expect(dirty()).toBe(false)
    // Typing on after a save is a new step: undoing it comes back to the saved state.
    editor.setSetting('Hero-1', 'heading', 'abc')
    expect(dirty()).toBe(true)
    editor.undo()
    expect(dirty()).toBe(false)
    editor.undo()
    expect(dirty()).toBe(true)
  })

  it('one undo history covers header, page and footer', () => {
    const editor = createEditor(
      loadParts({
        header: fixture('waimers-native-header'),
        main: fixture('waimers-native-home'),
        footer: fixture('waimers-native-footer'),
      }),
    )
    const before = JSON.stringify(editor.save())
    const headerFirst = editor.node('root:header')?.slots.content?.[0] as string
    const footerFirst = editor.node('root:footer')?.slots.content?.[0] as string
    editor.move(footerFirst, 'root:header', 'content', 0)
    editor.remove(headerFirst)
    expect(editor.save().footer?.content.length).toBe(
      fixture('waimers-native-footer').content.length - 1,
    )
    editor.undo()
    editor.undo()
    expect(JSON.stringify(editor.save())).toBe(before)
  })
})
