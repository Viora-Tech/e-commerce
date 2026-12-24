/**
 * SOURCE OF TRUTH: saved theme data ↔ the editor's normalised tree.
 * WHAT `loadTemplate` / `loadParts` index today's `theme_template` JSON (Puck sections, slots at
 * any depth, imported sections' Liquid blocks, zones); `saveTemplate` / `saveParts` write it back
 * with the same keys in the same order, so an unedited document saves byte-for-byte as it came.
 * WHY the saved data must stay readable as it is: no migration (docs/research/2026-12-own-editor.md).
 * Pure, browser safe.
 */
import type {
  EditorDoc,
  EditorNode,
  NodeId,
  StoredBlock,
  StoredLiquidBlock,
  TemplateData,
} from './types'

type Obj = Record<string, unknown>

const isObj = (v: unknown): v is Obj => typeof v === 'object' && v !== null && !Array.isArray(v)

/** A saved Puck block: a string `type` and a `props` object holding a string `id`. */
export const isStoredBlock = (v: unknown): v is StoredBlock =>
  isObj(v) && typeof v.type === 'string' && isObj(v.props) && typeof v.props.id === 'string'

/** A saved Liquid block: string `id` and `type`, and a `settings` object. */
export const isStoredLiquidBlock = (v: unknown): v is StoredLiquidBlock =>
  isObj(v) && typeof v.id === 'string' && typeof v.type === 'string' && isObj(v.settings)

/** A non-empty list of one kind of saved block: a slot. Empty lists stay plain props. */
export function slotKind(v: unknown): 'puck' | 'liquid' | null {
  if (!Array.isArray(v) || v.length === 0) return null
  if (v.every(isStoredBlock)) return 'puck'
  if (v.every(isStoredLiquidBlock)) return 'liquid'
  return null
}

/** A fresh node id that is not in `taken` (`base`, then `base#2`, `base#3` …). */
export function freeId(
  taken: Record<NodeId, unknown> | Map<NodeId, unknown>,
  base: string,
): NodeId {
  const has = (id: string) => (taken instanceof Map ? taken.has(id) : id in taken)
  if (!has(base)) return base
  let n = 2
  while (has(`${base}#${n}`)) n++
  return `${base}#${n}`
}

/** Where new nodes go while indexing: the document, or an operation's pending changes. */
export type NodeSink = {
  has(id: NodeId): boolean
  put(node: EditorNode): void
}

const ROOT_TOP = '@top'
const ROOT_OBJ = '@rootObj'
const ZONE_KEYS = '@zoneKeys'
const ZONE_OTHER = '@zoneOther'

/** Indexes one saved block (and everything in its slots) under `parent`; returns its node id. */
export function indexBlock(
  sink: NodeSink,
  value: StoredBlock | StoredLiquidBlock,
  parent: NodeId,
  slot: string,
): NodeId {
  if (isStoredBlock(value)) {
    const sid = value.props.id as string
    const id = freeIdIn(sink, sid)
    const props: Obj = {}
    const slots: Record<string, NodeId[]> = {}
    for (const [k, v] of Object.entries(value.props)) {
      if (k === 'id') continue
      if (slotKind(v))
        slots[k] = (v as (StoredBlock | StoredLiquidBlock)[]).map((c) => indexBlock(sink, c, id, k))
      else props[k] = v
    }
    const extra: Obj = {}
    for (const [k, v] of Object.entries(value)) if (k !== 'type' && k !== 'props') extra[k] = v
    sink.put({
      id,
      sid,
      type: value.type,
      shape: 'puck',
      parent,
      slot,
      props,
      keys: Object.keys(value.props),
      wrap: Object.keys(value),
      extra: Object.keys(extra).length ? extra : null,
      slots,
    })
    return id
  }
  const block = value as StoredLiquidBlock
  const id = freeIdIn(sink, `${parent}/${block.id}`)
  const slots: Record<string, NodeId[]> = {}
  const extra: Obj = {}
  for (const [k, v] of Object.entries(block)) {
    if (k === 'id' || k === 'type' || k === 'settings') continue
    if (slotKind(v) === 'liquid')
      slots[k] = (v as StoredLiquidBlock[]).map((c) => indexBlock(sink, c, id, k))
    else extra[k] = v
  }
  sink.put({
    id,
    sid: block.id,
    type: block.type,
    shape: 'liquid',
    parent,
    slot,
    props: block.settings,
    keys: Object.keys(block),
    wrap: [],
    extra: Object.keys(extra).length ? extra : null,
    slots,
  })
  return id
}

function freeIdIn(sink: NodeSink, base: string): NodeId {
  if (!sink.has(base)) return base
  let n = 2
  while (sink.has(`${base}#${n}`)) n++
  return `${base}#${n}`
}

const docSink = (doc: EditorDoc): NodeSink => ({
  has: (id) => id in doc.nodes,
  put: (node) => {
    doc.nodes[node.id] = node
  },
})

function indexRoot(doc: EditorDoc, part: string, data: TemplateData): void {
  const id = `root:${part}`
  const sink = docSink(doc)
  const slots: Record<string, NodeId[]> = {}
  const top: Obj = {}
  for (const [k, v] of Object.entries(data))
    if (k !== 'root' && k !== 'content' && k !== 'zones') top[k] = v
  const rootObj: Obj = {}
  const root = isObj(data.root) ? data.root : {}
  for (const [k, v] of Object.entries(root)) if (k !== 'props') rootObj[k] = v
  const zoneOther: Obj = {}
  const zones = isObj(data.zones) ? data.zones : null
  // Placeholder first, so children see their parent's id as taken.
  doc.nodes[id] = {
    id,
    sid: part,
    type: '@root',
    shape: 'root',
    parent: '',
    slot: '',
    props: {},
    keys: [],
    wrap: [],
    extra: null,
    slots: {},
  }
  slots.content = (Array.isArray(data.content) ? data.content : []).map((s) =>
    indexBlock(sink, s, id, 'content'),
  )
  if (zones)
    for (const [k, v] of Object.entries(zones)) {
      if (Array.isArray(v) && (v.length === 0 || slotKind(v)))
        slots[`zone:${k}`] = (v as StoredBlock[]).map((s) => indexBlock(sink, s, id, `zone:${k}`))
      else zoneOther[k] = v
    }
  doc.nodes[id] = {
    id,
    sid: part,
    type: '@root',
    shape: 'root',
    parent: '',
    slot: '',
    props: isObj(root.props) ? root.props : {},
    keys: Object.keys(data),
    wrap: Object.keys(root),
    extra: {
      [ROOT_TOP]: top,
      [ROOT_OBJ]: rootObj,
      [ZONE_KEYS]: zones ? Object.keys(zones) : null,
      [ZONE_OTHER]: zoneOther,
    },
    slots,
  }
  doc.parts[part] = id
}

/** One template row's saved JSON as an editor document with the single part `main`. */
export function loadTemplate(data: TemplateData, part = 'main'): EditorDoc {
  const doc: EditorDoc = { nodes: {}, parts: {} }
  indexRoot(doc, part, data)
  return doc
}

/**
 * Several template rows edited together (Customize: the header group, the page, the footer
 * group), each its own part, so one undo history covers the whole screen.
 */
export function loadParts(parts: Record<string, TemplateData>): EditorDoc {
  const doc: EditorDoc = { nodes: {}, parts: {} }
  for (const [name, data] of Object.entries(parts)) indexRoot(doc, name, data)
  return doc
}

/** Keys in saved order, then any added since (new settings, new slots). */
function orderedKeys(saved: readonly string[], ...sources: Obj[]): string[] {
  const seen = new Set(saved)
  const out = [...saved]
  for (const s of sources)
    for (const k of Object.keys(s))
      if (!seen.has(k)) {
        seen.add(k)
        out.push(k)
      }
  return out
}

/** The saved form of one node and everything under it. */
export function storedOf(doc: EditorDoc, id: NodeId): StoredBlock | StoredLiquidBlock {
  const node = doc.nodes[id]
  if (!node || node.shape === 'root') throw new Error(`No block ${id}`)
  const slotValue = (k: string) => (node.slots[k] ?? []).map((c) => storedOf(doc, c))
  if (node.shape === 'liquid') {
    const out: Obj = {}
    const extra = node.extra ?? {}
    for (const k of orderedKeys(node.keys, { settings: 1 }, extra, node.slots)) {
      if (k === 'id') out.id = node.sid
      else if (k === 'type') out.type = node.type
      else if (k === 'settings') out.settings = node.props
      else if (k in node.slots) out[k] = slotValue(k)
      else if (k in extra) out[k] = extra[k]
    }
    return out as StoredLiquidBlock
  }
  const props: Obj = {}
  for (const k of orderedKeys(node.keys, { id: 1 }, node.props, node.slots)) {
    if (k === 'id') props.id = node.sid
    else if (k in node.slots) props[k] = slotValue(k)
    else if (k in node.props) props[k] = node.props[k]
  }
  const out: Obj = {}
  const extra = node.extra ?? {}
  for (const k of orderedKeys(node.wrap, { type: 1, props: 1 }, extra)) {
    if (k === 'type') out.type = node.type
    else if (k === 'props') out.props = props
    else if (k in extra) out[k] = extra[k]
  }
  return out as StoredBlock
}

/** One part's saved JSON, keys in the order they were loaded. */
export function saveTemplate(doc: EditorDoc, part = 'main'): TemplateData {
  const root = doc.nodes[doc.parts[part] ?? '']
  if (!root) throw new Error(`No part ${part}`)
  const extra = root.extra ?? {}
  const top = (extra[ROOT_TOP] ?? {}) as Obj
  const rootObj = (extra[ROOT_OBJ] ?? {}) as Obj
  const zoneKeys = extra[ZONE_KEYS] as string[] | null
  const zoneOther = (extra[ZONE_OTHER] ?? {}) as Obj
  const zoneSlots = Object.keys(root.slots).filter((k) => k.startsWith('zone:'))
  const hasZones = zoneKeys !== null || zoneSlots.length > 0
  const out: Obj = {}
  for (const k of orderedKeys(
    root.keys,
    { root: 1, content: 1 },
    hasZones ? { zones: 1 } : {},
    top,
  )) {
    if (k === 'root') {
      const r: Obj = {}
      const withProps = root.wrap.includes('props') || Object.keys(root.props).length > 0
      for (const rk of orderedKeys(root.wrap, withProps ? { props: 1 } : {}, rootObj)) {
        if (rk === 'props') r.props = root.props
        else if (rk in rootObj) r[rk] = rootObj[rk]
      }
      out.root = r
    } else if (k === 'content')
      out.content = (root.slots.content ?? []).map((c) => storedOf(doc, c))
    else if (k === 'zones') {
      const z: Obj = {}
      const names = zoneSlots.map((s) => s.slice(5))
      for (const zk of orderedKeys(
        zoneKeys ?? [],
        Object.fromEntries(names.map((n) => [n, 1])),
        zoneOther,
      )) {
        const s = root.slots[`zone:${zk}`]
        if (s) z[zk] = s.map((c) => storedOf(doc, c))
        else if (zk in zoneOther) z[zk] = zoneOther[zk]
      }
      out.zones = z
    } else if (k in top) out[k] = top[k]
  }
  return out as TemplateData
}

/** Every part's saved JSON. */
export function saveParts(doc: EditorDoc): Record<string, TemplateData> {
  return Object.fromEntries(Object.keys(doc.parts).map((p) => [p, saveTemplate(doc, p)]))
}

// ---------------------------------------------------------------------------------------------
// Reading the tree

/** The node's ancestors, nearest first, ending at its root. */
export function ancestors(doc: EditorDoc, id: NodeId): NodeId[] {
  const out: NodeId[] = []
  let at = doc.nodes[id]?.parent
  while (at) {
    out.push(at)
    at = doc.nodes[at]?.parent
  }
  return out
}

/** The section a node belongs to (the node itself for a section), or null for a root. */
export function sectionOf(doc: EditorDoc, id: NodeId): NodeId | null {
  let at = doc.nodes[id]
  while (at && at.shape !== 'root') {
    const parent = doc.nodes[at.parent]
    if (parent?.shape === 'root') return at.id
    at = parent
  }
  return null
}

/** The part (template row) a node is saved in. */
export function partOf(doc: EditorDoc, id: NodeId): string | null {
  let at = doc.nodes[id]
  while (at && at.shape !== 'root') at = doc.nodes[at.parent]
  return at?.sid ?? null
}

/**
 * A node by its saved ids, as the canvas names it: a section's id, and optionally a block id
 * inside it (a Liquid block's id, or a nested Puck block's id). Null when there is none.
 */
export function findBySavedId(
  doc: EditorDoc,
  sectionSid: string,
  blockSid?: string | null,
): NodeId | null {
  for (const rootId of Object.values(doc.parts)) {
    const root = doc.nodes[rootId]
    if (!root) continue
    for (const list of Object.values(root.slots))
      for (const sectionId of list) {
        if (doc.nodes[sectionId]?.sid !== sectionSid) continue
        if (!blockSid) return sectionId
        const found = findBelow(doc, sectionId, blockSid)
        if (found) return found
      }
  }
  return null
}

function findBelow(doc: EditorDoc, id: NodeId, sid: string): NodeId | null {
  const node = doc.nodes[id]
  if (!node) return null
  for (const list of Object.values(node.slots))
    for (const child of list) {
      if (doc.nodes[child]?.sid === sid) return child
      const deeper = findBelow(doc, child, sid)
      if (deeper) return deeper
    }
  return null
}

/** Hidden in the editor's eye: Puck `props._hidden`, a Liquid block's `disabled`. */
export function isHidden(node: EditorNode): boolean {
  return node.shape === 'liquid' ? node.extra?.disabled === true : node.props._hidden === true
}
