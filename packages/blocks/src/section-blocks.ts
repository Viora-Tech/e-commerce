/**
 * SOURCE OF TRUTH KEYWORDS: section blocks, item blocks, visibleIf, field visibility, _key
 * WHAT:  Two rules our own sections share with Shopify's sections/blocks model.
 *        1. A field shows only when its `visibleIf` holds for the props beside it (Shopify's
 *           `visible_if`): "Seconds per scroll" only while Display is the marquee.
 *        2. Each item of a section's top-level list (announcements, slides, social links,
 *           logos, FAQ entries) is a block: it has a stable `_key` the editor selects it by, and
 *           a `_hidden` flag that leaves it out of the page without deleting it.
 * WHY:   The data stays the arrays every renderer already reads, so a saved theme renders the
 *        same; the editor only adds `_key` (and `_hidden` when a block is hidden), and the
 *        render wrapper (`withHiddenItemsStripped`) drops hidden items before any renderer
 *        sees them. Plain logic with no JSX, shared by the admin editor and the storefront.
 * WHERE: `puck-config.tsx` wraps every native section's render; the admin's Layers tree, block
 *        inspector and field list read the rest.
 */

/** One condition on a sibling setting. `field` may be a dotted path (`settings.layout.width`). */
export type VisibleIfRule = {
  field: string
  /** The setting is this value (or one of these values). */
  is?: unknown
  /** The setting is not this value (or none of these values). */
  not?: unknown
  /** The setting is empty (`true`: missing, '', [], false) or filled (`false`). */
  empty?: boolean
}

/** One rule, or several that must all hold. */
export type VisibleIf = VisibleIfRule | readonly VisibleIfRule[]

/** The item's stable id and its hidden flag. */
export const ITEM_KEY = '_key'
export const ITEM_HIDDEN = '_hidden'

type FieldLike = {
  type?: string | undefined
  visibleIf?: VisibleIf | undefined
  arrayFields?: Record<string, FieldLike> | undefined
}

type Item = Record<string, unknown>

const read = (props: Record<string, unknown>, path: string): unknown =>
  path.split('.').reduce<unknown>((value, key) => {
    if (value === null || typeof value !== 'object') return undefined
    return (value as Record<string, unknown>)[key]
  }, props)

const isEmpty = (value: unknown): boolean =>
  value === undefined ||
  value === null ||
  value === false ||
  (typeof value === 'string' && value.trim() === '') ||
  (Array.isArray(value) && value.length === 0)

const oneOf = (value: unknown, expected: unknown): boolean =>
  Array.isArray(expected) ? expected.includes(value) : value === expected

function ruleHolds(rule: VisibleIfRule, props: Record<string, unknown>): boolean {
  const value = read(props, rule.field)
  if ('is' in rule && !oneOf(value, rule.is)) return false
  if ('not' in rule && oneOf(value, rule.not)) return false
  if (rule.empty !== undefined && isEmpty(value) !== rule.empty) return false
  return true
}

/** Whether a field shows for these props: true without a `visibleIf`. */
export function fieldVisible(field: unknown, props: Record<string, unknown>): boolean {
  const rule = (field as FieldLike | null | undefined)?.visibleIf
  if (!rule) return true
  const rules = Array.isArray(rule) ? rule : [rule as VisibleIfRule]
  return rules.every((r) => ruleHolds(r, props))
}

/**
 * A section's lists whose items are blocks: its top-level `array` fields, except arrays whose
 * items hold slots (columns, tabs), which the tree shows as drop zones instead.
 */
export function blockListKeys(fields: Record<string, unknown> | undefined): string[] {
  return Object.entries(fields ?? {}).flatMap(([key, raw]) => {
    const field = raw as FieldLike
    if (field?.type !== 'array') return []
    const slotted = Object.values(field.arrayFields ?? {}).some((f) => f?.type === 'slot')
    return slotted ? [] : [key]
  })
}

const isItem = (value: unknown): value is Item =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

/** A key no item of the list has yet: `<list>-<n>`. */
export function newItemKey(list: string, items: readonly unknown[]): string {
  const taken = new Set(items.map((i) => (isItem(i) ? i[ITEM_KEY] : undefined)))
  let n = items.length
  while (taken.has(`${list}-${n}`)) n++
  return `${list}-${n}`
}

/**
 * The section's props with a `_key` on every item of its block lists, so each item is a block
 * the editor can select, reorder and hide. Items that have a unique key keep it; the others get
 * `<list>-<index>` (the same on every load until saved). The same object back when nothing was
 * missing, so an untouched section stays unedited.
 */
export function withItemKeys(
  props: Record<string, unknown>,
  fields: Record<string, unknown> | undefined,
): Record<string, unknown> {
  let next: Record<string, unknown> | null = null
  for (const list of blockListKeys(fields)) {
    const items = props[list]
    if (!Array.isArray(items)) continue
    const seen = new Set<string>()
    let changed = false
    const keyed = items.map((item, index) => {
      if (!isItem(item)) return item
      const key = item[ITEM_KEY]
      if (typeof key === 'string' && key !== '' && !seen.has(key)) {
        seen.add(key)
        return item
      }
      let fresh = `${list}-${index}`
      for (let n = items.length; seen.has(fresh); n++) fresh = `${list}-${n}`
      seen.add(fresh)
      changed = true
      return { ...item, [ITEM_KEY]: fresh }
    })
    if (!changed) continue
    next ??= { ...props }
    next[list] = keyed
  }
  return next ?? props
}

/**
 * Props without the hidden items of any top-level list, for rendering: a hidden block stays
 * saved (and listed in the editor) but is not drawn. The same object back when none is hidden.
 */
export function withoutHiddenItems<P extends Record<string, unknown>>(props: P): P {
  let next: Record<string, unknown> | null = null
  for (const [key, value] of Object.entries(props)) {
    if (!Array.isArray(value)) continue
    if (!value.some((item) => isItem(item) && item[ITEM_HIDDEN] === true)) continue
    next ??= { ...props }
    next[key] = value.filter((item) => !(isItem(item) && item[ITEM_HIDDEN] === true))
  }
  return (next ?? props) as P
}

type RenderableComponent = { render?: (props: never) => unknown }

/**
 * Every component's render, first dropping hidden list items (`withoutHiddenItems`). Imported
 * Liquid sections keep their own blocks (`disabled`), so `skip` leaves them as they are.
 */
export function withHiddenItemsStripped<C extends Record<string, RenderableComponent>>(
  components: C,
  skip: ReadonlySet<string>,
): C {
  const out: Record<string, RenderableComponent> = {}
  for (const [type, component] of Object.entries(components)) {
    const render = component.render as ((props: Record<string, unknown>) => unknown) | undefined
    out[type] =
      skip.has(type) || !render
        ? component
        : {
            ...component,
            render: ((props: Record<string, unknown>) =>
              render(withoutHiddenItems(props))) as never,
          }
  }
  return out as C
}
