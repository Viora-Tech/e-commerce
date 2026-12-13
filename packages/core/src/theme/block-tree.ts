/**
 * SOURCE OF TRUTH: a section built as a tree of groups and blocks (the Blocks theme). WHAT pure
 * helpers over a stored block whose children sit in slot props (`content: [{ type, props }]`):
 * find a node, list ids, insert, remove and move a node into any group at any depth, and give
 * every node a unique id without touching the ids it already has. WHY Layers, the canvas and
 * the starter templates all edit the same nested data, and a moved or pasted subtree must never
 * share an id with another node (Puck selects, the canvas clicks and section redraws go by id).
 * Pure, browser safe; knows nothing of the Puck config, only `isStoredBlock`.
 */
import { isStoredBlock, type StoredBlock } from './nested-blocks'

/**
 * How many levels of blocks a section may nest, as Shopify allows: the section's own blocks are
 * level 1, a block inside one of them level 2, and so on. A container at this level takes no
 * more children (Layers greys its "Add block"), and insert, move and paste refuse to go deeper.
 */
export const MAX_BLOCK_DEPTH = 8

/** Where a node sits: its parent block and the slot prop holding it. */
export type TreePlace = { parentId: string; slot: string; index: number }

/** The slot props of a block: every prop that is an array of stored blocks (an empty one too). */
export function slotKeys(block: StoredBlock, slots: readonly string[] = ['content']): string[] {
  return Object.entries(block.props)
    .filter(
      ([key, value]) =>
        Array.isArray(value) &&
        (slots.includes(key) || (value.length > 0 && value.every(isStoredBlock))),
    )
    .map(([key]) => key)
}

/** A block as stored, its id possibly missing. */
const isNode = (v: unknown): v is StoredBlock =>
  typeof v === 'object' &&
  v !== null &&
  typeof (v as StoredBlock).type === 'string' &&
  typeof (v as StoredBlock).props === 'object' &&
  (v as StoredBlock).props !== null

const childrenOf = (block: StoredBlock, slot: string): StoredBlock[] => {
  const value = block.props[slot]
  return Array.isArray(value) ? value.filter(isStoredBlock) : []
}

/** Every node, parents before children, with its place (none for the root). */
export function walkTree(
  root: StoredBlock,
  fn: (node: StoredBlock, place: TreePlace | null, depth: number) => void,
): void {
  const visit = (node: StoredBlock, place: TreePlace | null, depth: number) => {
    fn(node, place, depth)
    for (const slot of slotKeys(node))
      childrenOf(node, slot).forEach((child, index) => {
        visit(child, { parentId: node.props.id as string, slot, index }, depth + 1)
      })
  }
  visit(root, null, 0)
}

export function treeIds(root: StoredBlock): string[] {
  const ids: string[] = []
  walkTree(root, (node) => ids.push(node.props.id as string))
  return ids
}

export function findInTree(
  root: StoredBlock,
  id: string,
): { node: StoredBlock; place: TreePlace | null } | null {
  let found: { node: StoredBlock; place: TreePlace | null } | null = null
  walkTree(root, (node, place) => {
    if (!found && node.props.id === id) found = { node, place }
  })
  return found
}

/** `root` with the node `id` replaced by `fn(node)` (null removes it); untouched branches kept. */
function mapNode(
  root: StoredBlock,
  id: string,
  fn: (node: StoredBlock) => StoredBlock | null,
): StoredBlock | null {
  if (root.props.id === id) return fn(root)
  let changed = false
  const props: Record<string, unknown> = { ...root.props }
  for (const slot of slotKeys(root)) {
    const before = childrenOf(root, slot)
    const after = before.flatMap((child) => {
      const next = mapNode(child, id, fn)
      if (next !== child) changed = true
      return next ? [next] : []
    })
    props[slot] = after
  }
  return changed ? { ...root, props } : root
}

/** Levels below `node`: 0 for a block with no children, 1 for a group of plain blocks, … */
export function treeHeight(node: StoredBlock): number {
  let height = 0
  walkTree(node, (_n, _p, depth) => {
    if (depth > height) height = depth
  })
  return height
}

/** How deep node `id` sits under `root` (the root is 0, its children 1); null when absent. */
export function treeDepth(root: StoredBlock, id: string): number | null {
  let found: number | null = null
  walkTree(root, (node, _p, depth) => {
    if (found === null && node.props.id === id) found = depth
  })
  return found
}

/**
 * Whether `node` fits in a container at `parentDepth` (the section is 0): it lands one level
 * lower, and its own deepest child must stay within `MAX_BLOCK_DEPTH`.
 */
export const fitsBlockDepth = (parentDepth: number, node: StoredBlock): boolean =>
  parentDepth + 1 + treeHeight(node) <= MAX_BLOCK_DEPTH

export function removeFromTree(root: StoredBlock, id: string): StoredBlock {
  if (root.props.id === id) return root
  return mapNode(root, id, () => null) ?? root
}

/**
 * `node` placed into group `parentId`'s `slot` at `index` (clamped). Unchanged for an unknown
 * parent, or when the node would nest deeper than `MAX_BLOCK_DEPTH`.
 */
export function insertInTree(
  root: StoredBlock,
  node: StoredBlock,
  parentId: string,
  slot: string,
  index: number,
): StoredBlock {
  const parentDepth = treeDepth(root, parentId)
  if (parentDepth === null || !fitsBlockDepth(parentDepth, node)) return root
  return (
    mapNode(root, parentId, (parent) => {
      const list = [...childrenOf(parent, slot)]
      list.splice(Math.max(0, Math.min(index, list.length)), 0, node)
      return { ...parent, props: { ...parent.props, [slot]: list } }
    }) ?? root
  )
}

/**
 * Moves node `id` into `parentId`'s `slot` at `index` (as counted after it left its old place).
 * Refused (the tree comes back unchanged) for the root, an unknown node or parent, or a move
 * into the node itself or one of its own descendants, or one that would nest deeper than
 * `MAX_BLOCK_DEPTH`.
 */
export function moveInTree(
  root: StoredBlock,
  id: string,
  parentId: string,
  slot: string,
  index: number,
): StoredBlock {
  const found = findInTree(root, id)
  if (!found?.place) return root
  if (treeIds(found.node).includes(parentId)) return root
  const parentDepth = treeDepth(root, parentId)
  if (parentDepth === null || !fitsBlockDepth(parentDepth, found.node)) return root
  return insertInTree(removeFromTree(root, id), found.node, parentId, slot, index)
}

/**
 * Every node with a unique, non-empty id: ids already unique stay as they are (saved pages,
 * Layers selection and canvas clicks keep working); a missing id or a repeat (a pasted or
 * duplicated subtree) gets `makeId(type)`, tried again until it is free.
 */
export function withUniqueIds(root: StoredBlock, makeId: (type: string) => string): StoredBlock {
  const seen = new Set<string>()
  const fresh = (type: string) => {
    let id = makeId(type)
    while (seen.has(id)) id = makeId(type)
    return id
  }
  const visit = (node: StoredBlock): StoredBlock => {
    const own = typeof node.props.id === 'string' ? node.props.id : ''
    const id = own && !seen.has(own) ? own : fresh(node.type)
    seen.add(id)
    const props: Record<string, unknown> = { ...node.props, id }
    for (const slot of slotKeys(node)) {
      const value = node.props[slot]
      // Children without an id yet count too: they are what this gives an id to.
      props[slot] = (Array.isArray(value) ? value : []).filter(isNode).map(visit)
    }
    return { ...node, props }
  }
  return visit(root)
}
