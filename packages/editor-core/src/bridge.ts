/**
 * SOURCE OF TRUTH: the typed postMessage bridge between the editor and the canvas frame (the
 * real store page in design mode). WHAT message types both sides send, checked field by field
 * on arrival; `createBridge` to send and listen; `connectCanvas` wires an editor to it (click and
 * hover select, toolbar actions, settings and order changes redraw the page).
 * The names are today's `theme-design:*` messages (`@commerce/core/theme-design-mode`), so the
 * current storefront page understands them; `select` and `reorder` are new.
 */
import { findBySavedId, partOf, sectionOf, storedOf } from './doc'
import type { ChangeEvent, Editor } from './editor'
import type { NodeId } from './types'

// ---------------------------------------------------------------------------------------------
// Messages

/** Editor → canvas. */
export type EditorToCanvas =
  /** A Layers row hovered: outline that section (null: none). */
  | { type: 'theme-design:hover'; sectionId: string | null }
  /** New: the editor selected a section or block (the canvas draws its ring and scrolls to it). */
  | { type: 'theme-design:select'; sectionId: string | null; blockId: string | null }
  /** One section's settings changed: draw it again from `section` (its saved shape, unsaved edits in). */
  | { type: 'theme-design:section'; sectionId: string; template: string; section: unknown }
  /** A text setting changed: swap the words at once, before the section is redrawn. */
  | { type: 'theme-design:text'; sectionId: string; from: string; to: string }
  /** Sections were added, removed, moved or shown: fetch the page again. */
  | { type: 'theme-design:refresh'; full?: boolean | undefined; sections?: string[] | undefined }
  /** New: the order of one template's sections changed; the canvas can reorder in place. */
  | { type: 'theme-design:reorder'; template: string; order: string[] }

export const DESIGN_ACTIONS = ['ask', 'duplicate', 'hide', 'remove'] as const
export type DesignAction = (typeof DESIGN_ACTIONS)[number]

/** Canvas → editor. */
export type CanvasToEditor =
  | { type: 'theme-design:ready'; path?: string | undefined }
  | { type: 'theme-design:clicked'; sectionId: string; blockId: string | null }
  | { type: 'theme-design:hovered'; sectionId: string | null }
  | { type: 'theme-design:action'; action: DesignAction; sectionId: string }
  | {
      type: 'theme-design:add'
      sectionId: string
      rect: { x: number; y: number; width: number; height: number }
      before?: boolean | undefined
      group?: 'template' | undefined
    }
  | {
      type: 'theme-design:timing'
      kind: 'text' | 'section' | 'refresh'
      ms: number
      sectionId?: string | undefined
    }
  | {
      type: 'theme-design:key'
      key: string
      code: string
      ctrlKey: boolean
      metaKey: boolean
      shiftKey: boolean
      altKey: boolean
    }

type Obj = Record<string, unknown>
const str = (v: unknown) => typeof v === 'string'
const strOrNull = (v: unknown) => v === null || typeof v === 'string'
const optStr = (v: unknown) => v === undefined || typeof v === 'string'
const bool = (v: unknown) => typeof v === 'boolean'
const num = (v: unknown) => typeof v === 'number' && Number.isFinite(v)

const CANVAS_CHECKS: Record<CanvasToEditor['type'], (d: Obj) => boolean> = {
  'theme-design:ready': (d) => optStr(d.path),
  'theme-design:clicked': (d) => str(d.sectionId) && strOrNull(d.blockId),
  'theme-design:hovered': (d) => strOrNull(d.sectionId),
  'theme-design:action': (d) =>
    str(d.sectionId) && (DESIGN_ACTIONS as readonly unknown[]).includes(d.action),
  'theme-design:add': (d) => {
    const r = d.rect as Obj | null
    return (
      str(d.sectionId) &&
      typeof r === 'object' &&
      r !== null &&
      num(r.x) &&
      num(r.y) &&
      num(r.width) &&
      num(r.height) &&
      (d.before === undefined || bool(d.before)) &&
      (d.group === undefined || d.group === 'template')
    )
  },
  'theme-design:timing': (d) =>
    ['text', 'section', 'refresh'].includes(d.kind as string) && num(d.ms) && optStr(d.sectionId),
  'theme-design:key': (d) =>
    str(d.key) &&
    str(d.code) &&
    bool(d.ctrlKey) &&
    bool(d.metaKey) &&
    bool(d.shiftKey) &&
    bool(d.altKey),
}

const EDITOR_CHECKS: Record<EditorToCanvas['type'], (d: Obj) => boolean> = {
  'theme-design:hover': (d) => strOrNull(d.sectionId),
  'theme-design:select': (d) => strOrNull(d.sectionId) && strOrNull(d.blockId),
  'theme-design:section': (d) => str(d.sectionId) && str(d.template) && 'section' in d,
  'theme-design:text': (d) => str(d.sectionId) && str(d.from) && str(d.to),
  'theme-design:refresh': (d) =>
    (d.full === undefined || bool(d.full)) &&
    (d.sections === undefined || (Array.isArray(d.sections) && d.sections.every(str))),
  'theme-design:reorder': (d) => str(d.template) && Array.isArray(d.order) && d.order.every(str),
}

const check = (checks: Record<string, (d: Obj) => boolean>, data: unknown): boolean => {
  if (typeof data !== 'object' || data === null) return false
  const fn = checks[(data as Obj).type as string]
  return fn ? fn(data as Obj) : false
}

/** A message from the canvas, every field the right type. */
export const isCanvasMessage = (data: unknown): data is CanvasToEditor => check(CANVAS_CHECKS, data)
/** A message from the editor, every field the right type. */
export const isEditorMessage = (data: unknown): data is EditorToCanvas => check(EDITOR_CHECKS, data)

// ---------------------------------------------------------------------------------------------
// Transport

/** What a window looks like to the bridge (a real `Window`, or a fake in tests). */
export type MessageSource = {
  addEventListener(
    type: 'message',
    fn: (event: { data: unknown; origin: string; source?: unknown }) => void,
  ): void
  removeEventListener(
    type: 'message',
    fn: (event: { data: unknown; origin: string; source?: unknown }) => void,
  ): void
}
export type MessageTarget = { postMessage(message: unknown, targetOrigin: string): void }

export type BridgeOptions = {
  /** The window to listen on (the editor's own window, or the frame's). */
  self: MessageSource
  /** The other side (`iframe.contentWindow`, or `window.parent`); null while it is not there. */
  peer: () => MessageTarget | null
  /** The other side's origin: messages are sent only to it and accepted only from it. */
  peerOrigin: string
}

type Side<In> = In extends { type: infer T } ? T : never

export type Bridge<Out extends { type: string }, In extends { type: string }> = {
  send(message: Out): boolean
  on<T extends Side<In>>(type: T, handler: (message: Extract<In, { type: T }>) => void): () => void
  destroy(): void
}

function makeBridge<Out extends { type: string }, In extends { type: string }>(
  options: BridgeOptions,
  accept: (data: unknown) => data is In,
): Bridge<Out, In> {
  const handlers = new Map<string, Set<(m: In) => void>>()
  const listener = (event: { data: unknown; origin: string; source?: unknown }) => {
    if (event.origin !== options.peerOrigin) return
    const peer = options.peer()
    if (event.source !== undefined && peer && event.source !== peer) return
    if (!accept(event.data)) return
    for (const h of handlers.get(event.data.type) ?? []) h(event.data)
  }
  options.self.addEventListener('message', listener)
  return {
    send(message) {
      const peer = options.peer()
      if (!peer) return false
      peer.postMessage(message, options.peerOrigin)
      return true
    },
    on(type, handler) {
      const set = handlers.get(type) ?? new Set()
      handlers.set(type, set)
      set.add(handler as (m: In) => void)
      return () => set.delete(handler as (m: In) => void)
    },
    destroy() {
      options.self.removeEventListener('message', listener)
      handlers.clear()
    },
  }
}

/** The editor's end: sends `EditorToCanvas`, hears `CanvasToEditor`. */
export const createEditorBridge = (options: BridgeOptions) =>
  makeBridge<EditorToCanvas, CanvasToEditor>(options, isCanvasMessage)

/** The canvas's end: sends `CanvasToEditor`, hears `EditorToCanvas`. */
export const createCanvasBridge = (options: BridgeOptions) =>
  makeBridge<CanvasToEditor, EditorToCanvas>(options, isEditorMessage)

// ---------------------------------------------------------------------------------------------
// Wiring an editor to the canvas

export type ConnectOptions = {
  /** The template name the canvas uses for a part (`main` → `home`). Default: the part name. */
  templateOf?: ((part: string) => string) | undefined
  /** The toolbar's Ask button (the AI panel); not an editor operation. */
  onAsk?: ((sectionNode: NodeId) => void) | undefined
}

/**
 * Wires an editor to its canvas: clicks and hovers in the page select and hover in the editor;
 * the toolbar's Duplicate / Hide / Remove run as editor operations; each change redraws just the
 * sections it touched (`text` first for a typed word, then `section`), or refreshes the page when
 * sections were added, removed, moved or hidden. Returns a function that undoes the wiring.
 */
export function connectCanvas(
  editor: Editor,
  bridge: Bridge<EditorToCanvas, CanvasToEditor>,
  options: ConnectOptions = {},
): () => void {
  const templateOf = options.templateOf ?? ((p: string) => p)
  const saved = (id: NodeId | null) => (id ? (editor.node(id)?.sid ?? null) : null)
  /** The canvas's names for a node: its section's saved id and, for a block, its own. */
  const names = (id: NodeId | null) => {
    if (!id) return { sectionId: null, blockId: null }
    const section = sectionOf(editor.doc, id)
    return { sectionId: saved(section), blockId: section === id ? null : saved(id) }
  }
  let fromCanvasHover = false
  const offs = [
    bridge.on('theme-design:clicked', (m) =>
      editor.select(findBySavedId(editor.doc, m.sectionId, m.blockId)),
    ),
    bridge.on('theme-design:hovered', (m) => {
      fromCanvasHover = true
      editor.hover(m.sectionId ? findBySavedId(editor.doc, m.sectionId) : null)
      fromCanvasHover = false
    }),
    bridge.on('theme-design:action', (m) => {
      const id = findBySavedId(editor.doc, m.sectionId)
      if (!id) return
      if (m.action === 'duplicate') editor.duplicate(id)
      else if (m.action === 'hide') editor.toggleHidden(id)
      else if (m.action === 'remove') editor.remove(id)
      else options.onAsk?.(id)
    }),
    editor.store.select(
      (s) => s.hovered,
      (id) => {
        if (!fromCanvasHover)
          bridge.send({ type: 'theme-design:hover', sectionId: names(id).sectionId })
      },
    ),
    editor.store.select(
      (s) => s.selected,
      (id) => bridge.send({ type: 'theme-design:select', ...names(id) }),
    ),
    editor.onChange((event) => sendChanges(editor, bridge, event, templateOf)),
  ]
  return () => {
    for (const off of offs) off()
  }
}

/** Turns one change into the fewest canvas messages. */
function sendChanges(
  editor: Editor,
  bridge: Bridge<EditorToCanvas, CanvasToEditor>,
  event: ChangeEvent,
  templateOf: (part: string) => string,
): void {
  const doc = editor.doc
  let structural = false
  const reorders: EditorToCanvas[] = []
  const sections = new Set<NodeId>()
  for (const { before, after } of event.changes) {
    const node = after ?? before
    if (!node) continue
    if (node.shape === 'root') {
      // Same sections in a new order: the canvas can reorder in place. Anything else: refetch.
      for (const slot of new Set([
        ...Object.keys(before?.slots ?? {}),
        ...Object.keys(after?.slots ?? {}),
      ])) {
        const a = before?.slots[slot] ?? []
        const b = after?.slots[slot] ?? []
        if (a === b) continue
        const same = a.length === b.length && a.every((id) => b.includes(id))
        if (!same) structural = true
        else if (a.some((id, i) => id !== b[i]))
          reorders.push({
            type: 'theme-design:reorder',
            template: templateOf(node.sid),
            order: b.map((id) => doc.nodes[id]?.sid ?? id),
          })
      }
      continue
    }
    const isSection = doc.nodes[node.parent]?.shape === 'root'
    if (isSection && (!before || !after)) structural = true
    if (isSection && before && after && before.props._hidden !== after.props._hidden)
      structural = true
    if (after) {
      const s = sectionOf(doc, after.id)
      // A section only moved: its own settings are unchanged, nothing to redraw.
      if (
        s &&
        !(isSection && before && before.props === after.props && before.slots === after.slots)
      )
        sections.add(s)
    }
  }
  if (structural) {
    bridge.send({ type: 'theme-design:refresh', full: true })
    return
  }
  for (const m of reorders) bridge.send(m)
  // One text setting typed into: swap the words first, with no round trip.
  if (event.changes.length === 1) {
    const { before, after } = event.changes[0] as ChangeEvent['changes'][number]
    if (before && after) {
      const keys = Object.keys(after.props).filter((k) => after.props[k] !== before.props[k])
      const k = keys[0]
      const from = k === undefined ? undefined : before.props[k]
      const to = k === undefined ? undefined : after.props[k]
      const section = sectionOf(doc, after.id)
      if (
        keys.length === 1 &&
        typeof from === 'string' &&
        typeof to === 'string' &&
        from &&
        section
      )
        bridge.send({
          type: 'theme-design:text',
          sectionId: doc.nodes[section]?.sid ?? '',
          from,
          to,
        })
    }
  }
  for (const s of sections) {
    const node = doc.nodes[s]
    if (!node) continue
    bridge.send({
      type: 'theme-design:section',
      sectionId: node.sid,
      template: templateOf(partOf(doc, s) ?? ''),
      section: storedOf(doc, s),
    })
  }
}
