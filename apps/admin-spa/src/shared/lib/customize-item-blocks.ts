import {
  blockListKeys,
  fieldVisible,
  ITEM_HIDDEN,
  ITEM_KEY,
  newItemKey,
  withItemKeys,
} from '@commerce/blocks/section-blocks'
import { withFreshBlockIds } from '@commerce/core/theme'

/**
 * Our own sections' list items as Shopify-style blocks: each announcement, slide, social link
 * or logo is a row under its section in Layers (add, drag, hide, duplicate, remove) and opens
 * its own settings alone. The data stays the section's arrays (`@commerce/blocks`
 * section-blocks): every change here returns the section's next props, so the tree dispatches
 * one Puck edit (one undo step). Plain logic with no JSX.
 */

export type ItemFieldLike = {
  type?: string | undefined
  label?: string | undefined
  max?: number | undefined
  min?: number | undefined
  arrayFields?: Record<string, unknown> | undefined
  defaultItemProps?: Record<string, unknown> | ((index: number) => Record<string, unknown>)
  getItemSummary?: ((item: Record<string, unknown>, index?: number) => string) | undefined
  /** The list's own add row in Layers ("Add announcement"); without it, "Add block". */
  addLabel?: string | undefined
  /** A choice each item should differ in (a social link's `platform`): new items skip used ones. */
  uniqueBy?: string | undefined
}

type Fields = Record<string, unknown> | undefined
type Props = Record<string, unknown>
type Item = Record<string, unknown>

/** One block row; `index` is its place among all the section's rows (what the tree passes back). */
export type ItemBlockRow = {
  index: number
  id: string
  /** The list it belongs to (the section's array field). */
  type: string
  title: string
  /** The list's name, shown after the title when the section has more than one list. */
  typeName: string | null
  hidden: boolean
  list: string
  at: number
  /** The item's platform (a social link), so Layers draws its logo. */
  glyph?: string | undefined
}

/** Where a block sits: its list, its place in it, the item and the list's field. */
export type ItemBlockPlace = { list: string; at: number; item: Item; field: ItemFieldLike }

/** Settings read as the block's own words, in order of preference. */
const TITLE_KEYS = ['heading', 'title', 'question', 'text', 'label', 'name', 'quote', 'author']

const itemsOf = (props: Props, list: string): Item[] =>
  Array.isArray(props[list]) ? (props[list] as Item[]) : []

const plain = (value: string) =>
  value
    .replace(/<[^>]*>/g, ' ')
    .replace(/&nbsp;/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()

/** The item's own words (its heading, text…), cut to a row's length. */
function textTitle(item: Item): string | null {
  for (const key of TITLE_KEYS) {
    const value = item[key]
    if (typeof value !== 'string') continue
    const text = plain(value)
    if (text.length >= 2) return text.length > 60 ? `${text.slice(0, 57)}…` : text
  }
  return null
}

const fieldOf = (fields: Fields, list: string) => (fields?.[list] ?? {}) as ItemFieldLike

/** A stored key, not words: `footer-shop`, `full_bleed`. */
const KEY_LIKE = /^[a-z0-9]+(?:[_-][a-z0-9]+)+$/

type OptionField = { options?: readonly { label?: unknown; value?: unknown }[] }

/**
 * The summary as words a person reads: a choice's stored value becomes its option label
 * ("instagram" → "Instagram"), and a stored key or handle is not a name at all (null).
 */
function humanSummary(summary: string, field: ItemFieldLike): string | null {
  for (const sub of Object.values(field.arrayFields ?? {})) {
    const option = (sub as OptionField).options?.find((o) => o.value === summary)
    if (option && typeof option.label === 'string') return option.label
  }
  return KEY_LIKE.test(summary) ? null : summary
}

/** "Announcement 2": the list's own word for one item (its summary of an empty item), numbered. */
function numberedName(field: ItemFieldLike, at: number, fallback: (index: number) => string) {
  const word = field.getItemSummary?.({}, at)
  return word && !KEY_LIKE.test(word) ? `${word} ${at + 1}` : fallback(at)
}

/** A block's name drawn from outside its settings (a footer Menu block: its menu's name). */
export type ItemNameOf = (list: string, item: Record<string, unknown>) => string | null

/** The id a row goes by: its `_key`, or the one `withItemKeys` would give it. */
const keyOf = (item: Item, list: string, at: number) =>
  typeof item[ITEM_KEY] === 'string' && item[ITEM_KEY] !== ''
    ? (item[ITEM_KEY] as string)
    : `${list}-${at}`

/** Lists of the section that are drawn from store data (`$loop`) have no blocks of their own. */
const isLinked = (props: Props, list: string) => props[list] != null && !Array.isArray(props[list])

/** Every block of the section, list by list, in the order the tree shows them. */
export function itemBlockRows(
  props: Props,
  fields: Fields,
  fallback: (index: number) => string,
  nameOf?: ItemNameOf,
): ItemBlockRow[] {
  const lists = blockListKeys(fields).filter((list) => !isLinked(props, list))
  const rows: ItemBlockRow[] = []
  for (const list of lists) {
    const field = fieldOf(fields, list)
    itemsOf(props, list).forEach((item, at) => {
      const summary = field.getItemSummary?.(item, at)
      // A summary that is only the list's word for an empty item ("Collection") says nothing
      // about this one, so it is numbered instead ("Collection 2").
      const ownSummary = summary && summary !== field.getItemSummary?.({}, at) ? summary : null
      // Its own words, else a name from outside (a menu's), else a readable summary, else
      // "Announcement 2": never a stored key or handle.
      const title =
        textTitle(item) ??
        nameOf?.(list, item) ??
        (ownSummary ? humanSummary(ownSummary, field) : null) ??
        numberedName(field, at, fallback)
      rows.push({
        index: rows.length,
        id: keyOf(item, list, at),
        type: list,
        title,
        typeName: lists.length > 1 ? (field.label ?? list) : null,
        hidden: item[ITEM_HIDDEN] === true,
        list,
        at,
        glyph: typeof item.platform === 'string' ? item.platform : undefined,
      })
    })
  }
  return rows
}

/** The lists a block can be added to now (shown, and under their `max`), as the "Add block" menu. */
export function itemBlockTypes(
  props: Props,
  fields: Fields,
): { type: string; name: string; addLabel?: string | undefined }[] {
  return blockListKeys(fields)
    .filter((list) => !isLinked(props, list))
    .filter((list) => fieldVisible(fields?.[list], props))
    .filter((list) => {
      const max = fieldOf(fields, list).max
      return max === undefined || itemsOf(props, list).length < max
    })
    .map((list) => {
      const { label, addLabel } = fieldOf(fields, list)
      return { type: list, name: label ?? list, ...(addLabel ? { addLabel } : {}) }
    })
}

/** The block with this id, or null when it is gone (removed, undone). */
export function findItemBlock(props: Props, fields: Fields, id: string): ItemBlockPlace | null {
  for (const list of blockListKeys(fields)) {
    const items = itemsOf(props, list)
    const at = items.findIndex((item, i) => keyOf(item, list, i) === id)
    if (at >= 0) return { list, at, item: items[at] as Item, field: fieldOf(fields, list) }
  }
  return null
}

/** Props with the list's items replaced, every item keyed. */
function withList(props: Props, fields: Fields, list: string, items: Item[]): Props {
  return withItemKeys({ ...props, [list]: items }, fields)
}

/**
 * A list flagged `uniqueBy` (a social link's platform): a new item takes the first option no
 * item uses yet, instead of the default every time (a second Instagram). Unchanged when all are
 * used or the list is not flagged.
 */
function withUnusedChoice(item: Item, items: Item[], field: ItemFieldLike): Item {
  const key = field.uniqueBy
  if (!key) return item
  const used = new Set(items.map((i) => i[key]))
  if (!used.has(item[key])) return item
  const options = (field.arrayFields?.[key] as OptionField | undefined)?.options ?? []
  const free = options.find((o) => !used.has(o.value))
  return free ? { ...item, [key]: free.value } : item
}

/** Props with a new block at the end of `list` (its default item), and the new block's id. */
export function withItemBlockAdded(
  props: Props,
  fields: Fields,
  list: string,
): { props: Props; id: string } {
  const field = fieldOf(fields, list)
  const items = itemsOf(props, list)
  const defaults =
    typeof field.defaultItemProps === 'function'
      ? field.defaultItemProps(items.length)
      : (field.defaultItemProps ?? {})
  const id = newItemKey(list, items)
  const fresh = withUnusedChoice({ ...defaults }, items, field)
  return { props: withList(props, fields, list, [...items, { ...fresh, [ITEM_KEY]: id }]), id }
}

/** Props with the block hidden, or shown again. */
export function withItemBlockToggled(props: Props, fields: Fields, list: string, at: number) {
  return withList(
    props,
    fields,
    list,
    itemsOf(props, list).map((item, i) => {
      if (i !== at) return item
      const { [ITEM_HIDDEN]: hidden, ...rest } = item
      return hidden === true ? rest : { ...item, [ITEM_HIDDEN]: true }
    }),
  )
}

/** Props with a copy of the block right after it (nothing when the list is full). */
export function withItemBlockDuplicated(props: Props, fields: Fields, list: string, at: number) {
  const items = itemsOf(props, list)
  const max = fieldOf(fields, list).max
  const item = items[at]
  if (!item || (max !== undefined && items.length >= max)) return props
  const copy = { ...withFreshBlockIds({ ...item }), [ITEM_KEY]: newItemKey(list, items) }
  return withList(props, fields, list, [...items.slice(0, at + 1), copy, ...items.slice(at + 1)])
}

/** Props without the block (nothing when the list is at its `min`). */
export function withItemBlockRemoved(props: Props, fields: Fields, list: string, at: number) {
  const items = itemsOf(props, list)
  if (items.length <= (fieldOf(fields, list).min ?? 0)) return props
  return withList(
    props,
    fields,
    list,
    items.filter((_, i) => i !== at),
  )
}

/** Props with one setting of the block changed. */
export function withItemBlockValue(
  props: Props,
  fields: Fields,
  list: string,
  at: number,
  key: string,
  value: unknown,
) {
  return withList(
    props,
    fields,
    list,
    itemsOf(props, list).map((item, i) => (i === at ? { ...item, [key]: value } : item)),
  )
}

/**
 * Props with each list in the order of `ids` (the tree's rows after a drag). A row dragged into
 * another list's run stays in its own list, at the place its neighbours give it.
 */
export function withItemBlocksOrdered(props: Props, fields: Fields, ids: string[]): Props {
  const place = new Map(ids.map((id, i) => [id, i]))
  let next = props
  for (const list of blockListKeys(fields)) {
    const items = itemsOf(props, list)
    if (items.length < 2) continue
    const order = items
      .map((item, at) => ({ item, at, rank: place.get(keyOf(item, list, at)) ?? at }))
      .sort((a, b) => a.rank - b.rank || a.at - b.at)
    if (order.every((o, i) => o.at === i)) continue
    next = withList(
      next,
      fields,
      list,
      order.map((o) => o.item),
    )
  }
  return next
}
