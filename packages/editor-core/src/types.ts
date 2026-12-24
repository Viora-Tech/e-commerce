/** SOURCE OF TRUTH: the editor's in-memory page tree and the saved shapes it reads and writes. No dependencies. */

/** An editor node's own key: unique in the document (saved ids can repeat across sections). */
export type NodeId = string

/**
 * One of our sections or slot blocks as saved today (Puck data): `{ type, props: { id, … } }`.
 * Slots are arrays of these inside `props` (a Group's `content`), at any depth.
 */
export type StoredBlock = { type: string; props: Record<string, unknown> } & Record<string, unknown>

/** A block of an imported (Liquid) section as saved: `{ id, type, settings, disabled? }`. */
export type StoredLiquidBlock = {
  id: string
  type: string
  settings: Record<string, unknown>
} & Record<string, unknown>

/** One `theme_template` row's `sections` / `draft` JSON (`@commerce/core/theme` TemplateData). */
export type TemplateData = {
  root: { props?: Record<string, unknown> | undefined } & Record<string, unknown>
  content: StoredBlock[]
  zones?: Record<string, unknown> | undefined
} & Record<string, unknown>

/**
 * `puck`: our section or slot block. `liquid`: an imported section's block. `root`: one saved
 * template row (its `root.props` are the node's props; `content` and each zone are its slots).
 */
export type NodeShape = 'puck' | 'liquid' | 'root'

export type EditorNode = {
  readonly id: NodeId
  /** The id as saved (`props.id`, or the Liquid block's `id`); the part name for a root. */
  readonly sid: string
  readonly type: string
  readonly shape: NodeShape
  /** The parent node ('' for a root). */
  readonly parent: NodeId
  /** Where in the parent it sits: a prop key (`content`, `blocks`), or `zone:<key>` on a root. */
  readonly slot: string
  /** Settings: Puck props without `id` and slots; a Liquid block's `settings`; a root's props. */
  readonly props: Readonly<Record<string, unknown>>
  /** Saved key order (Puck props / Liquid block keys / template keys), so a save is byte-identical. */
  readonly keys: readonly string[]
  /** Saved key order of the wrapper object (`type`, `props`, …) for Puck; root: `root` object keys. */
  readonly wrap: readonly string[]
  /** Other saved keys, kept as they are. */
  readonly extra: Readonly<Record<string, unknown>> | null
  readonly slots: Readonly<Record<string, readonly NodeId[]>>
}

/**
 * The normalised document. `nodes` is changed in place, but a changed node is always a new
 * object (copy on write), so a selector that picks a node sees the change.
 */
export type EditorDoc = {
  nodes: Record<NodeId, EditorNode>
  /** Root node id per part (`main`, or `header` / `main` / `footer`), in page order. */
  parts: Record<string, NodeId>
}
