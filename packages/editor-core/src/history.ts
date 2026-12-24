/**
 * SOURCE OF TRUTH: undo and redo. WHAT one entry holds, per changed node, the node before and
 * after (the nodes are immutable, so this is the patch); its cost follows the size of the change.
 * Typing in one field is one entry: a change with the same `group` as the last entry, within
 * `mergeMs` (default: no time limit) and before `seal()` (a field lost focus), is merged into it. At most `limit` entries (default 100).
 * Idea from Instatic's patch history (MIT); written fresh here.
 */
import type { EditorNode, NodeId } from './types'

export type NodeChanges = Map<NodeId, EditorNode | null>

export type HistoryEntry = {
  /** Node after the change (null: removed). */
  forward: NodeChanges
  /** Node before the change (null: did not exist). */
  inverse: NodeChanges
  group: string | null
  label: string | null
  at: number
  /** New on every push and merge: the editor compares it with the one saved (`head`). */
  id: number
}

export type HistoryOptions = {
  limit?: number | undefined
  mergeMs?: number | undefined
  now?: (() => number) | undefined
}

export class History {
  private past: HistoryEntry[] = []
  private future: HistoryEntry[] = []
  private sealed = true
  private nextId = 1
  readonly limit: number
  readonly mergeMs: number
  private readonly now: () => number

  constructor(options: HistoryOptions = {}) {
    this.limit = options.limit ?? 100
    this.mergeMs = options.mergeMs ?? Number.POSITIVE_INFINITY
    this.now = options.now ?? (() => Date.now())
  }

  get canUndo(): boolean {
    return this.past.length > 0
  }
  get canRedo(): boolean {
    return this.future.length > 0
  }
  get size(): number {
    return this.past.length
  }
  /**
   * Which state the document is in: the id of the last entry not undone (0: the start). Undoing
   * back to a state gives its id again, so `head === savedHead` means "as saved" even after
   * edits that were undone.
   */
  get head(): number {
    return this.past[this.past.length - 1]?.id ?? 0
  }

  /** Records a change; merges it into the last entry when it continues the same group. */
  push(
    forward: NodeChanges,
    inverse: NodeChanges,
    group: string | null = null,
    label: string | null = null,
  ): void {
    if (forward.size === 0) return
    this.future = []
    const at = this.now()
    const last = this.past[this.past.length - 1]
    if (
      group !== null &&
      last &&
      !this.sealed &&
      last.group === group &&
      at - last.at <= this.mergeMs
    ) {
      for (const [id, node] of forward) last.forward.set(id, node)
      // The first "before" of each node wins: undo goes back to before the typing started.
      for (const [id, node] of inverse) if (!last.inverse.has(id)) last.inverse.set(id, node)
      last.at = at
      // The entry now ends somewhere new: a save before the merge no longer matches it.
      last.id = this.nextId++
      return
    }
    this.past.push({ forward, inverse, group, label, at, id: this.nextId++ })
    if (this.past.length > this.limit) this.past.shift()
    this.sealed = group === null
  }

  /** The next change starts a new entry (a field lost focus, Enter was pressed). */
  seal(): void {
    this.sealed = true
  }

  /** The entry to undo, moved to the redo list; apply its `inverse`. */
  undo(): HistoryEntry | null {
    const entry = this.past.pop()
    if (!entry) return null
    this.future.push(entry)
    this.sealed = true
    return entry
  }

  /** The entry to redo, moved back; apply its `forward`. */
  redo(): HistoryEntry | null {
    const entry = this.future.pop()
    if (!entry) return null
    this.past.push(entry)
    this.sealed = true
    return entry
  }

  clear(): void {
    this.past = []
    this.future = []
    this.sealed = true
  }
}
