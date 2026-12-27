/**
 * The router's query string as plain strings, the way Next and nuqs read it: TanStack Router's
 * default JSON-parses values ("2" becomes the number 2, `"a"` keeps its quotes). A key given
 * more than once becomes an array, in order.
 */
export function parseSearch(searchStr: string): Record<string, string | string[]> {
  const out: Record<string, string | string[]> = {}
  for (const [key, value] of new URLSearchParams(searchStr)) {
    const seen = out[key]
    if (seen === undefined) out[key] = value
    else out[key] = Array.isArray(seen) ? [...seen, value] : [seen, value]
  }
  return out
}

export function stringifySearch(search: Record<string, unknown>): string {
  const params = new URLSearchParams()
  for (const [key, value] of Object.entries(search)) {
    if (value === undefined || value === null) continue
    for (const v of Array.isArray(value) ? value : [value]) {
      params.append(key, typeof v === 'string' ? v : JSON.stringify(v))
    }
  }
  const s = params.toString()
  return s ? `?${s}` : ''
}
