/**
 * SOURCE OF TRUTH: list item names (`getItemSummary`) across the JSON field list. WHAT functions
 * cannot travel as JSON, so the server turns each list's `getItemSummary` into a recipe
 * (`summaryRecipe`: the settings it reads, first one filled wins, else its fallback words, `{n}`
 * for the item's number) and the browser makes the function again (`withSummaries`). A summary
 * the recipe cannot reproduce exactly is left out (Layers then names the item from its words, as
 * before). Plain logic.
 */

export type SummaryRecipe = { keys: string[]; fallback: string }
type Summary = (item: Record<string, unknown>, index?: number) => string

/** The recipe of `fn`, or null when it does more than "first filled setting, else words". */
export function summaryRecipe(fn: Summary): SummaryRecipe | null {
  const keys: string[] = []
  const probe = () =>
    new Proxy({} as Record<string, unknown>, {
      get(_, key) {
        if (typeof key === 'string' && !keys.includes(key)) keys.push(key)
        return undefined
      },
    })
  let first: string
  let second: string
  try {
    first = String(fn(probe(), 0) ?? '')
    second = String(fn(probe(), 1) ?? '')
  } catch {
    return null
  }
  let fallback = first
  if (first !== second) {
    const numbered = first.replace(/1(?!.*1)/, '{n}')
    if (numbered === first || numbered.replace('{n}', '2') !== second) return null
    fallback = numbered
  }
  const recipe = { keys, fallback }
  const rebuilt = summaryFn(recipe)
  try {
    for (const key of keys) {
      const item = { [key]: 'Zq item' }
      if (String(fn(item, 0) ?? '') !== rebuilt(item, 0)) return null
    }
  } catch {
    return null
  }
  return recipe
}

/** `getItemSummary` made again from its recipe. */
export function summaryFn(recipe: SummaryRecipe): Summary {
  return (item, index = 0) => {
    for (const key of recipe.keys) {
      const value = item[key]
      if (typeof value === 'string' && value.trim()) return value
    }
    return recipe.fallback.replace('{n}', String(index + 1))
  }
}

type FieldNode = Record<string, unknown>

const isNode = (v: unknown): v is FieldNode => !!v && typeof v === 'object' && !Array.isArray(v)

/** A copy of `fields` with every list's `getItemSummary` as `summary` (a recipe), for JSON. */
export function recipesIn(fields: unknown): unknown {
  if (Array.isArray(fields)) return fields.map(recipesIn)
  if (!isNode(fields)) return fields
  const out: FieldNode = {}
  for (const [key, value] of Object.entries(fields)) {
    if (key === 'getItemSummary' && typeof value === 'function') {
      const recipe = summaryRecipe(value as Summary)
      if (recipe) out.summary = recipe
    } else out[key] = recipesIn(value)
  }
  return out
}

/** `fields` (as JSON) with each list's `summary` recipe turned back into `getItemSummary`. */
export function withSummaries<T>(fields: T): T {
  if (Array.isArray(fields)) return fields.map(withSummaries) as T
  if (!isNode(fields)) return fields
  const out: FieldNode = {}
  for (const [key, value] of Object.entries(fields)) {
    if (key === 'summary' && isNode(value) && Array.isArray(value.keys))
      out.getItemSummary = summaryFn(value as SummaryRecipe)
    else out[key] = withSummaries(value)
  }
  return out as T
}
