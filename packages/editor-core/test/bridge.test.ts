import { describe, expect, it } from 'vitest'
// Today's message list (pure file, no imports): every message the editor sends with an existing
// name must still be accepted by the current storefront page.
import { isDesignModeMessage } from '../../core/src/theme/design-mode-messages'
import {
  type CanvasToEditor,
  connectCanvas,
  createCanvasBridge,
  createEditor,
  createEditorBridge,
  type EditorToCanvas,
  isCanvasMessage,
  isEditorMessage,
  loadTemplate,
  type MessageSource,
} from '../src'
import { fixture } from './helpers'

type Handler = (e: { data: unknown; origin: string; source?: unknown }) => void

/** A fake window pair: posting to one delivers on the other, with the sender's origin. */
type FakeWindow = MessageSource & {
  origin: string
  handlers: Set<Handler>
  peer: FakeWindow | null
  postMessage(message: unknown, targetOrigin: string): void
}

function fakeWindows() {
  const make = (origin: string): FakeWindow => {
    const handlers = new Set<Handler>()
    const win: FakeWindow = {
      origin,
      handlers,
      peer: null,
      addEventListener: (_t: 'message', fn: Handler) => handlers.add(fn),
      removeEventListener: (_t: 'message', fn: Handler) => handlers.delete(fn),
      postMessage(message: unknown, targetOrigin: string) {
        // `this` window receives; the sender is its peer.
        if (targetOrigin !== origin) return
        const data = structuredClone(message)
        for (const h of handlers) h({ data, origin: win.peer?.origin ?? '', source: win.peer })
      },
    }
    return win
  }
  const admin = make('https://admin.test')
  const frame = make('https://shop.test')
  admin.peer = frame
  frame.peer = admin
  return { admin, frame }
}

const setup = () => {
  const { admin, frame } = fakeWindows()
  const editorSide = createEditorBridge({
    self: admin as MessageSource,
    peer: () => frame,
    peerOrigin: frame.origin,
  })
  const canvasSide = createCanvasBridge({
    self: frame as MessageSource,
    peer: () => admin,
    peerOrigin: admin.origin,
  })
  const toCanvas: EditorToCanvas[] = []
  for (const t of ['hover', 'select', 'section', 'text', 'refresh', 'reorder'] as const)
    canvasSide.on(`theme-design:${t}`, (m) => toCanvas.push(m))
  return { admin, frame, editorSide, canvasSide, toCanvas }
}

describe('message checks', () => {
  it('accepts well-formed messages and refuses wrong field types', () => {
    expect(isCanvasMessage({ type: 'theme-design:clicked', sectionId: 'a', blockId: null })).toBe(
      true,
    )
    expect(isCanvasMessage({ type: 'theme-design:clicked', sectionId: 1, blockId: null })).toBe(
      false,
    )
    expect(
      isCanvasMessage({ type: 'theme-design:action', sectionId: 'a', action: 'explode' }),
    ).toBe(false)
    expect(
      isCanvasMessage({
        type: 'theme-design:add',
        sectionId: 'a',
        rect: { x: 1, y: 2, width: 3, height: 4 },
      }),
    ).toBe(true)
    expect(isCanvasMessage({ type: 'theme-design:add', sectionId: 'a', rect: { x: 1 } })).toBe(
      false,
    )
    expect(
      isEditorMessage({ type: 'theme-design:reorder', template: 'home', order: ['a', 'b'] }),
    ).toBe(true)
    expect(isEditorMessage({ type: 'theme-design:reorder', template: 'home', order: [1] })).toBe(
      false,
    )
    expect(isEditorMessage({ type: 'theme-design:clicked', sectionId: 'a', blockId: null })).toBe(
      false,
    )
    expect(isCanvasMessage(null)).toBe(false)
  })

  it('every message with an existing name is one the current page accepts', () => {
    const existing: (EditorToCanvas | CanvasToEditor)[] = [
      { type: 'theme-design:hover', sectionId: null },
      { type: 'theme-design:section', sectionId: 'a', template: 'home', section: {} },
      { type: 'theme-design:text', sectionId: 'a', from: 'x', to: 'y' },
      { type: 'theme-design:refresh', full: true },
      { type: 'theme-design:clicked', sectionId: 'a', blockId: null },
      { type: 'theme-design:hovered', sectionId: 'a' },
      { type: 'theme-design:action', action: 'hide', sectionId: 'a' },
      { type: 'theme-design:ready' },
    ]
    for (const m of existing) expect(isDesignModeMessage(m)).toBe(true)
  })
})

describe('transport', () => {
  it('delivers only from the expected origin and window', () => {
    const { admin, editorSide } = setup()
    const got: CanvasToEditor[] = []
    editorSide.on('theme-design:hovered', (m) => got.push(m))
    for (const h of admin.handlers)
      h({ data: { type: 'theme-design:hovered', sectionId: 'x' }, origin: 'https://evil.test' })
    for (const h of admin.handlers)
      h({
        data: { type: 'theme-design:hovered', sectionId: 'x' },
        origin: 'https://shop.test',
        source: {},
      })
    for (const h of admin.handlers)
      h({ data: { type: 'theme-design:hovered', sectionId: 7 }, origin: 'https://shop.test' })
    expect(got).toEqual([])
    for (const h of admin.handlers)
      h({ data: { type: 'theme-design:hovered', sectionId: 'x' }, origin: 'https://shop.test' })
    expect(got).toHaveLength(1)
    editorSide.destroy()
    expect(admin.handlers.size).toBe(0)
  })

  it('send reports false while the other side is not there', () => {
    const { admin } = fakeWindows()
    const b = createEditorBridge({
      self: admin as MessageSource,
      peer: () => null,
      peerOrigin: 'x',
    })
    expect(b.send({ type: 'theme-design:hover', sectionId: null })).toBe(false)
  })
})

describe('connectCanvas', () => {
  const wired = (data = fixture('waimers-glide-home')) => {
    const s = setup()
    const editor = createEditor(loadTemplate(data))
    const off = connectCanvas(editor, s.editorSide, {
      templateOf: (p) => (p === 'main' ? 'home' : p),
    })
    return { ...s, editor, off }
  }

  it('a click in the page selects the block; selecting in the editor rings it in the page', () => {
    const { editor, canvasSide, toCanvas } = wired()
    canvasSide.send({
      type: 'theme-design:clicked',
      sectionId: 'LiquidSection-hero',
      blockId: 'video_slide_NRn8RN',
    })
    expect(editor.store.get().selected).toBe('LiquidSection-hero/video_slide_NRn8RN')
    expect(toCanvas.at(-1)).toEqual({
      type: 'theme-design:select',
      sectionId: 'LiquidSection-hero',
      blockId: 'video_slide_NRn8RN',
    })
  })

  it('hover goes both ways without echoing back', () => {
    const { editor, canvasSide, toCanvas } = wired()
    canvasSide.send({ type: 'theme-design:hovered', sectionId: 'LiquidSection-hero' })
    expect(editor.store.get().hovered).toBe('LiquidSection-hero')
    expect(toCanvas.filter((m) => m.type === 'theme-design:hover')).toEqual([])
    editor.hover(null)
    expect(toCanvas.at(-1)).toEqual({ type: 'theme-design:hover', sectionId: null })
  })

  it('a text setting sends the words first, then the section to redraw', () => {
    const { editor, toCanvas } = wired()
    const blockId = 'LiquidSection-hero/video_slide_NRn8RN'
    editor.setSetting(blockId, 'heading', 'Hi')
    editor.setSetting(blockId, 'heading', 'Hi there')
    const last = toCanvas.slice(-2)
    expect(last[0]).toEqual({
      type: 'theme-design:text',
      sectionId: 'LiquidSection-hero',
      from: 'Hi',
      to: 'Hi there',
    })
    expect(last[1]).toMatchObject({
      type: 'theme-design:section',
      sectionId: 'LiquidSection-hero',
      template: 'home',
    })
    const section = (
      last[1] as { section: { props: { blocks: { id: string; settings: { heading: string } }[] } } }
    ).section
    expect(section.props.blocks.find((b) => b.id === 'video_slide_NRn8RN')?.settings.heading).toBe(
      'Hi there',
    )
  })

  it('moving a section sends reorder; adding, removing or hiding one refreshes the page', () => {
    const { editor, toCanvas } = wired()
    const content = editor.node('root:main')?.slots.content ?? []
    editor.move(content[0] as string, 'root:main', 'content', 2)
    expect(toCanvas.at(-1)).toMatchObject({ type: 'theme-design:reorder', template: 'home' })
    expect((toCanvas.at(-1) as { order: string[] }).order[2]).toBe(
      editor.node(content[0] as string)?.sid,
    )
    toCanvas.length = 0
    editor.toggleHidden(content[1] as string)
    editor.duplicate(content[1] as string)
    editor.undo()
    expect(toCanvas).toEqual([
      { type: 'theme-design:refresh', full: true },
      { type: 'theme-design:refresh', full: true },
      { type: 'theme-design:refresh', full: true },
    ])
  })

  it('the toolbar actions run as editor operations, and unwiring stops everything', () => {
    const { editor, canvasSide, toCanvas, off } = wired()
    const count = () => editor.node('root:main')?.slots.content?.length
    const n = count() as number
    canvasSide.send({
      type: 'theme-design:action',
      action: 'duplicate',
      sectionId: 'LiquidSection-hero',
    })
    expect(count()).toBe(n + 1)
    canvasSide.send({
      type: 'theme-design:action',
      action: 'remove',
      sectionId: 'LiquidSection-hero',
    })
    expect(count()).toBe(n)
    off()
    toCanvas.length = 0
    canvasSide.send({ type: 'theme-design:action', action: 'remove', sectionId: 'nope' })
    editor.select(null)
    editor.undo()
    expect(toCanvas).toEqual([])
  })
})
