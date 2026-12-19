/** Which result the Search tab puts on top: only a clear hit, never a guess. */

type OrderLike = { id: string; number: number }
type CustomerLike = { id: string; name: string | null; email: string | null }
type ProductLike = { id: string; title: string }

export type BestMatch = { kind: 'order' | 'customer' | 'product'; id: string }

const clean = (s: string | null | undefined) => (s ?? '').trim().toLowerCase()

/** "#2480" or "2480" as an order number. */
export function orderNumberOf(term: string): number | null {
  const m = /^#?(\d{1,9})$/.exec(term.trim())
  return m ? Number(m[1]) : null
}

/** A single digit is an order number already; words need two letters. */
export function canSearch(term: string): boolean {
  const t = term.trim()
  return t.length >= 2 || orderNumberOf(t) !== null
}

/**
 * The exact order number, else the customer whose name, email or phone was typed, else the product
 * called exactly that, else the one customer whose name starts with the words. Otherwise nothing.
 */
export function bestMatch(
  term: string,
  found: { orders: OrderLike[]; customers: CustomerLike[]; products: ProductLike[] },
): BestMatch | null {
  const q = clean(term)
  const n = orderNumberOf(q)
  const order = n === null ? undefined : found.orders.find((o) => o.number === n)
  if (order) return { kind: 'order', id: order.id }

  const { customers } = found
  const exact = customers.find((c) => clean(c.name) === q || clean(c.email) === q)
  // The server matches a phone only when the whole number is right, so one hit is the one.
  const byPhone = q.replace(/\D/g, '').length >= 10 && customers.length === 1 ? customers[0] : null
  const person = exact ?? byPhone
  if (person) return { kind: 'customer', id: person.id }

  const product = found.products.find((p) => clean(p.title) === q)
  if (product) return { kind: 'product', id: product.id }

  const starting = customers.filter((c) => clean(c.name).startsWith(q))
  const only = starting.length === 1 ? starting[0] : undefined
  return only ? { kind: 'customer', id: only.id } : null
}
