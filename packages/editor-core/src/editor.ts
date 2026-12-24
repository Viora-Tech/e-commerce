/**
 * SOURCE OF TRUTH: one open editor: the document, selection, hover, undo history and the store
 * that tells the UI what changed. WHAT `createEditor(doc)` gives the operations as methods; each
 * call is one undo step (or joins the last one, for typing). Framework free.
 */
import { isHidden, saveParts } from './doc'
import { History, type HistoryOptions, type NodeChanges } from './history'
import * as ops from './ops'
import { createStore, type Store } from './store'
import type {
  EditorDoc,
  EditorNode,
  NodeId,
  StoredBlock,
  StoredLiquidBlock,
  TemplateData,
} from './types'

export type EditorState = {
  doc: EditorDoc
  /** Goes up by one on every change of the document (do, undo, redo). */
  rev: number
  /** `rev` when last saved. */
  savedRev: number
  /** The history state the document is in (`History.head`); `isDirty` compares it with `savedHead`. */
  head: number
  /** `head` when last saved: undoing back to the saved state is not a change. */
  savedHead: number
  selected: NodeId | null
  hovered: NodeId | null
  canUndo: boolean
  canRedo: boolean
}

/** Unsaved changes: the document is not in the state last saved (undoing back to it counts as saved). */
export const isDirty = (s: Pick<EditorState, 'head' | 'savedHead'>): boolean =>
  s.head !== s.savedHead

export type ChangeSource = 'do' | 'undo' | 'redo'

/** What one change did, node by node (null: not there before / removed). */
export type ChangeEvent = {
  source: ChangeSource
  changes: { id: NodeId; before: EditorNode | null; after: EditorNode | null }[]
}

export type RunOptions = {
  /** Same group as the last change (and not sealed): joins its undo step. Typing uses `field:<id>:<key>`. */
  group?: string | undefined
  label?: string | undefined
}

export type Editor = {
  readonly store: Store<EditorState>
  readonly history: History
  get doc(): EditorDoc
  node(id: NodeId): EditorNode | undefined
  /** Runs any operation on a Tx as one undo step; returns what `fn` returns. */
  run<T>(fn: (tx: ops.Tx) => T, options?: RunOptions): T
  insert(parent: NodeId, slot: string, index: number, block: ops.NewBlock): NodeId
  insertStored(
    parent: NodeId,
    slot: string,
    index: number,
    value: StoredBlock | StoredLiquidBlock,
  ): NodeId
  remove(id: NodeId): void
  move(id: NodeId, toParent: NodeId, toSlot: string, index: number): void
  duplicate(id: NodeId): NodeId
  setHidden(id: NodeId, hidden: boolean): void
  toggleHidden(id: NodeId): void
  /** One setting. Repeated calls on the same field join one undo step until `history.seal()`. */
  setSetting(id: NodeId, key: string, value: unknown): void
  setSettings(id: NodeId, changes: Record<string, unknown>, options?: RunOptions): void
  undo(): boolean
  redo(): boolean
  select(id: NodeId | null): void
  hover(id: NodeId | null): void
  /** Every part as saved JSON (today's `theme_template` shape). */
  save(): Record<string, TemplateData>
  /** The current state is what is saved now (after a successful draft write). */
  markSaved(): void
  /** Hears every document change with the nodes before and after (the canvas bridge uses it). */
  onChange(listener: (event: ChangeEvent) => void): () => void
}

export function createEditor(doc: EditorDoc, options: HistoryOptions = {}): Editor {
  const history = new History(options)
  const store = createStore<EditorState>({
    doc,
    rev: 0,
    savedRev: 0,
    head: 0,
    savedHead: 0,
    selected: null,
    hovered: null,
    canUndo: false,
    canRedo: false,
  })
  const listeners = new Set<(event: ChangeEvent) => void>()

  /** Writes node changes into the doc; returns what each node was before. */
  const apply = (changes: NodeChanges): NodeChanges => {
    const before: NodeChanges = new Map()
    for (const [id, node] of changes) {
      before.set(id, doc.nodes[id] ?? null)
      if (node) doc.nodes[id] = node
      else delete doc.nodes[id]
    }
    return before
  }

  const publish = (source: ChangeSource, before: NodeChanges, after: NodeChanges) => {
    store.set((s) => {
      const gone = (id: NodeId | null) => (id && !(id in doc.nodes) ? null : id)
      return {
        ...s,
        rev: s.rev + 1,
        head: history.head,
        selected: gone(s.selected),
        hovered: gone(s.hovered),
        canUndo: history.canUndo,
        canRedo: history.canRedo,
      }
    })
    if (listeners.size === 0) return
    const event: ChangeEvent = {
      source,
      changes: [...after].map(([id, node]) => ({
        id,
        before: before.get(id) ?? null,
        after: node,
      })),
    }
    for (const l of listeners) l(event)
  }

  const run = <T>(fn: (tx: ops.Tx) => T, opts: RunOptions = {}): T => {
    const tx = new ops.Tx(doc)
    const result = fn(tx)
    if (tx.changes.size === 0) return result
    const before = apply(tx.changes)
    history.push(tx.changes, before, opts.group ?? null, opts.label ?? null)
    publish('do', before, tx.changes)
    return result
  }

  const replay = (source: 'undo' | 'redo'): boolean => {
    const entry = source === 'undo' ? history.undo() : history.redo()
    if (!entry) return false
    const target = source === 'undo' ? entry.inverse : entry.forward
    const before = apply(target)
    publish(source, before, target)
    return true
  }

  return {
    store,
    history,
    get doc() {
      return doc
    },
    node: (id) => doc.nodes[id],
    run,
    insert: (parent, slot, index, block) =>
      run((tx) => ops.insert(tx, parent, slot, index, block), { label: 'add' }),
    insertStored: (parent, slot, index, value) =>
      run((tx) => ops.insertStored(tx, parent, slot, index, value), { label: 'add' }),
    remove: (id) => run((tx) => ops.remove(tx, id), { label: 'remove' }),
    move: (id, toParent, toSlot, index) =>
      run((tx) => ops.move(tx, id, toParent, toSlot, index), { label: 'move' }),
    duplicate: (id) => run((tx) => ops.duplicate(tx, id), { label: 'duplicate' }),
    setHidden: (id, hidden) => run((tx) => ops.setHidden(tx, id, hidden), { label: 'hide' }),
    toggleHidden(id) {
      const node = doc.nodes[id]
      if (node) run((tx) => ops.setHidden(tx, id, !isHidden(node)), { label: 'hide' })
    },
    setSetting: (id, key, value) =>
      run((tx) => ops.setProps(tx, id, { [key]: value }), {
        group: `field:${id}:${key}`,
        label: 'edit',
      }),
    setSettings: (id, changes, opts) => run((tx) => ops.setProps(tx, id, changes), opts),
    undo: () => replay('undo'),
    redo: () => replay('redo'),
    select(id) {
      if (store.get().selected !== id) {
        history.seal()
        store.set((s) => ({ ...s, selected: id }))
      }
    },
    hover(id) {
      if (store.get().hovered !== id) store.set((s) => ({ ...s, hovered: id }))
    },
    save: () => saveParts(doc),
    markSaved() {
      // Typing on after a save starts a new step, so undo comes back to the saved state.
      history.seal()
      store.set((s) => ({ ...s, savedRev: s.rev, savedHead: s.head }))
    },
    onChange(listener) {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },
  }
}
