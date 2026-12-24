/**
 * SOURCE OF TRUTH: every change the editor can make to a page: add, remove, move, duplicate,
 * hide, set a setting. WHAT each runs inside a `Tx` that collects the changed nodes (new node
 * objects, copy on write); the editor turns a Tx into one undo step whose size is the size of
 * the change, never a copy of the document. Pure.
 */
import { indexBlock, isStoredBlock, type NodeSink, storedOf } from './doc'
import type { EditorDoc, EditorNode, NodeId, StoredBlock, StoredLiquidBlock } from './types'

/** Pending changes of one operation: `null` marks a node removed. */
export class Tx {
  readonly changes = new Map<NodeId, EditorNode | null>()
  constructor(readonly doc: EditorDoc) {}

  get(id: NodeId): EditorNode {
    const pending = this.changes.get(id)
    const node = pending === undefined ? this.doc.nodes[id] : pending
    if (!node) throw new Error(`No node ${id}`)
    return node
  }
  has(id: NodeId): boolean {
    const pending = this.changes.get(id)
    return pending === undefined ? id in this.doc.nodes : pending !== null
  }
  put(node: EditorNode): void {
    this.changes.set(node.id, node)
  }
  drop(id: NodeId): void {
    this.changes.set(id, null)
  }
  /** A sink that indexes into this Tx (new ids avoid both the doc and pending nodes). */
  sink(): NodeSink {
    return { has: (id) => this.has(id), put: (n) => this.put(n) }
  }
  /** The saved form of a node, pending changes included. */
  stored(id: NodeId): StoredBlock | StoredLiquidBlock {
    const view: EditorDoc = {
      parts: this.doc.parts,
      nodes: new Proxy(this.doc.nodes, {
        get: (target, key: string) => {
          const p = this.changes.get(key)
          return p === undefined ? target[key] : (p ?? undefined)
        },
      }),
    }
    return storedOf(view, id)
  }
}

const withSlot = (node: EditorNode, slot: string, ids: readonly NodeId[]): EditorNode => ({
  ...node,
  slots: { ...node.slots, [slot]: ids },
})

/** A short random id part, letters and digits. */
export function randomPart(length = 6): string {
  const chars = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789'
  let out = ''
  for (let i = 0; i < length; i++) out += chars[Math.floor(Math.random() * chars.length)]
  return out
}

/** A new saved id in today's style: `Hero-<uuid>` (Puck), `slide_Ab3dE9` (Liquid blocks). */
export function newSavedId(type: string, shape: 'puck' | 'liquid'): string {
  if (shape === 'liquid') return `${type}_${randomPart(6)}`
  const uuid =
    globalThis.crypto?.randomUUID?.() ?? `${randomPart(8)}-${randomPart(4)}-${randomPart(12)}`
  return `${type}-${uuid}`
}

/** `value` with every saved id inside it (nested slots and Liquid blocks too) made new. */
export function withFreshIds<T extends StoredBlock | StoredLiquidBlock>(value: T): T {
  const walk = (v: unknown): unknown => {
    if (Array.isArray(v)) return v.map(walk)
    if (typeof v !== 'object' || v === null) return v
    const o = v as Record<string, unknown>
    if (isStoredBlock(o)) {
      const props: Record<string, unknown> = {}
      for (const [k, pv] of Object.entries(o.props))
        props[k] = k === 'id' ? newSavedId(o.type, 'puck') : walk(pv)
      return { ...o, props }
    }
    if (typeof o.id === 'string' && typeof o.type === 'string' && typeof o.settings === 'object') {
      const out: Record<string, unknown> = {}
      for (const [k, lv] of Object.entries(o))
        out[k] =
          k === 'id' ? newSavedId(o.type as string, 'liquid') : k === 'settings' ? lv : walk(lv)
      return out
    }
    return v
  }
  return walk(value) as T
}

const clampIndex = (index: number, length: number) => (index < 0 || index > length ? length : index)

/** Puts a saved block (with all it holds) at `index` of `parent`'s `slot`; returns its node id. */
export function insertStored(
  tx: Tx,
  parent: NodeId,
  slot: string,
  index: number,
  value: StoredBlock | StoredLiquidBlock,
): NodeId {
  const p = tx.get(parent)
  const id = indexBlock(tx.sink(), value, parent, slot)
  const list = [...(p.slots[slot] ?? [])]
  list.splice(clampIndex(index, list.length), 0, id)
  // A slot saved as an empty list was a plain prop until now: it becomes the slot.
  const props =
    slot in p.props
      ? Object.fromEntries(Object.entries(p.props).filter(([k]) => k !== slot))
      : p.props
  tx.put({ ...withSlot(tx.get(parent), slot, list), props })
  return id
}

export type NewBlock = {
  type: string
  props?: Record<string, unknown> | undefined
  /** Default: Liquid in an imported section's `blocks`, otherwise one of ours. */
  shape?: 'puck' | 'liquid' | undefined
}

/** Adds a new section or block with a fresh saved id; returns its node id. */
export function insert(
  tx: Tx,
  parent: NodeId,
  slot: string,
  index: number,
  block: NewBlock,
): NodeId {
  const p = tx.get(parent)
  const shape =
    block.shape ??
    (slot === 'blocks' && (p.shape === 'liquid' || p.type === 'LiquidSection') ? 'liquid' : 'puck')
  const sid = newSavedId(block.type, shape)
  const value =
    shape === 'liquid'
      ? { id: sid, type: block.type, settings: { ...(block.props ?? {}) } }
      : { type: block.type, props: { id: sid, ...(block.props ?? {}) } }
  return insertStored(tx, parent, slot, index, value)
}

function dropTree(tx: Tx, id: NodeId): void {
  const node = tx.get(id)
  for (const list of Object.values(node.slots)) for (const child of list) dropTree(tx, child)
  tx.drop(id)
}

/** Removes a node and everything inside it. */
export function remove(tx: Tx, id: NodeId): void {
  const node = tx.get(id)
  if (node.shape === 'root') throw new Error('A template cannot be removed')
  const parent = tx.get(node.parent)
  tx.put(
    withSlot(
      parent,
      node.slot,
      (parent.slots[node.slot] ?? []).filter((c) => c !== id),
    ),
  )
  dropTree(tx, id)
}

/** True when `id` is `ancestor` or sits somewhere inside it. */
function isInside(tx: Tx, id: NodeId, ancestor: NodeId): boolean {
  let at: NodeId | undefined = id
  while (at) {
    if (at === ancestor) return true
    at = tx.has(at) ? tx.get(at).parent : undefined
  }
  return false
}

/**
 * Moves a node to `index` of `toParent`'s `toSlot` (the index counts the list without the node,
 * so moving down one in the same list is `index + 1`). A node never moves into itself.
 */
export function move(tx: Tx, id: NodeId, toParent: NodeId, toSlot: string, index: number): void {
  const node = tx.get(id)
  if (node.shape === 'root') throw new Error('A template cannot be moved')
  if (isInside(tx, toParent, id)) throw new Error('A block cannot move inside itself')
  const from = tx.get(node.parent)
  tx.put(
    withSlot(
      from,
      node.slot,
      (from.slots[node.slot] ?? []).filter((c) => c !== id),
    ),
  )
  const to = tx.get(toParent)
  const list = [...(to.slots[toSlot] ?? [])]
  list.splice(clampIndex(index, list.length), 0, id)
  tx.put(withSlot(to, toSlot, list))
  tx.put({ ...tx.get(id), parent: toParent, slot: toSlot })
}

/** A copy right after the node, every saved id inside it new; returns the copy's node id. */
export function duplicate(tx: Tx, id: NodeId): NodeId {
  const node = tx.get(id)
  if (node.shape === 'root') throw new Error('A template cannot be duplicated')
  const at = (tx.get(node.parent).slots[node.slot] ?? []).indexOf(id)
  return insertStored(tx, node.parent, node.slot, at + 1, withFreshIds(tx.stored(id)))
}

/** Shows or hides a node, the way it is saved today (`_hidden`, or `disabled` on a Liquid block). */
export function setHidden(tx: Tx, id: NodeId, hidden: boolean): void {
  const node = tx.get(id)
  if (node.shape === 'liquid') {
    const extra = { ...(node.extra ?? {}) }
    if (hidden) extra.disabled = true
    else delete extra.disabled
    tx.put({ ...node, extra: Object.keys(extra).length ? extra : null })
    return
  }
  // Shown again: no key (renders the same as today's `_hidden: false`, and keeps saves small).
  setProps(tx, id, { _hidden: hidden ? true : undefined })
}

/** Changes settings; `undefined` removes one. Works on roots too (a template's own settings). */
export function setProps(tx: Tx, id: NodeId, changes: Record<string, unknown>): void {
  const node = tx.get(id)
  const props: Record<string, unknown> = { ...node.props }
  for (const [k, v] of Object.entries(changes)) {
    if (k === 'id' && node.shape === 'puck') throw new Error('The saved id is not a setting')
    if (k in node.slots)
      throw new Error(`"${k}" holds blocks; change it with insert, move or remove`)
    if (v === undefined) delete props[k]
    else props[k] = v
  }
  tx.put({ ...node, props })
}
