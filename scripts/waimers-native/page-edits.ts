/**
 * What a page's unsaved Customize draft really changed. Opening a page in the editor can write a
 * draft nobody made: values its blocks look up as it loads (a Product count's number, the tabs'
 * labels), and, on a block saved before a setting existed, that setting filled in with its own
 * default. Neither is an edit. Everything else is, and `convert-home.ts` refuses to write over it.
 * Pure.
 */

/** Values blocks look up while a page is open (a Product count's number, a grid's products). */
const LOOKED_UP = new Set(['total', 'resolved', 'hasCard', 'labels'])

type Bag = Record<string, unknown>
/** A block type's default settings, or nothing for a type it does not know. */
export type DefaultsOf = (type: string) => Bag | undefined

const isBag = (v: unknown): v is Bag => !!v && typeof v === 'object' && !Array.isArray(v)
const isBlock = (v: unknown): v is { type: string; props: Bag } =>
  isBag(v) && typeof v.type === 'string' && isBag(v.props)

/** The same value written the same way whatever its key order. */
const text = (value: unknown) =>
  JSON.stringify(value, (_key, v) =>
    isBag(v)
      ? Object.fromEntries(Object.entries(v).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)))
      : v,
  )

/** Where `draft` differs from `saved` by more than looked-up values and filled-in defaults. */
export function pageEdits(saved: unknown, draft: unknown, defaultsOf: DefaultsOf): string[] {
  const edits: string[] = []
  const compare = (a: unknown, b: unknown, path: string, defaults?: Bag) => {
    if (text(a) === text(b)) return
    if (Array.isArray(a) && Array.isArray(b) && a.length === b.length) {
      a.forEach((item, i) => {
        compare(item, b[i], `${path}/${i}`)
      })
      return
    }
    if (!isBag(a) || !isBag(b)) {
      edits.push(path)
      return
    }
    const sameBlock = isBlock(a) && isBlock(b) && a.type === b.type
    for (const key of new Set([...Object.keys(a), ...Object.keys(b)])) {
      const inside = `${path}/${key}`
      if (sameBlock && key === 'props') {
        compare(a.props, b.props, inside, defaultsOf(a.type) ?? {})
        continue
      }
      // Only a block's own settings can be looked up or filled in.
      if (defaults && LOOKED_UP.has(key)) continue
      const filledIn =
        defaults && !(key in a) && key in defaults && text(b[key]) === text(defaults[key])
      if (!filledIn) compare(a[key], b[key], inside)
    }
  }
  compare(saved, draft, '')
  return edits
}
