/*
 * The checkout form page's shadow rows (step 10, docs/handoff/changes/2027-01-03-rs-checkout-step-10.md).
 * Pure, so it is tested without a server: what Rust's `POST checkout/page-plan` answered, as
 * `rust_handback` rows (path, reason). Rust compares on its side (it draws the page from the props
 * Next gave `CheckoutForm`, and again with its own ways to pay and discount line in them); this
 * only turns its answer into rows.
 */

/** Rust's answer (`actions/checkout/page_plan.rs`). */
export type PagePlan = {
  same: boolean
  differs?: { field: string; ts: string; rs: string }[]
  html?: { same: boolean; at?: number; ts?: string; rs?: string }
}

/**
 * `private`: a signed-in shopper's page, whose HTML holds their name, phone, email and
 * addresses: its HTML row keeps where the drawings part, never what they say there.
 */
export type PageAsk = { plan: PagePlan | null; fallback: string | null; private?: boolean }

/** Longest side of a difference kept in a row (the reason column is cut again when stored). */
const SIDE_MAX = 200

const side = (v: unknown): string => String(v ?? '').slice(0, SIDE_MAX)

/** The rows for one page view: a tally, then one per differing read and one for the HTML. */
export function pageRows(ask: PageAsk): [string, string][] {
  const path = 'page-plan'
  if (!ask.plan) return [[path, ask.fallback ?? 'no plan']]
  if (typeof ask.plan.same !== 'boolean') return [[path, 'answer not a plan']]
  if (ask.plan.same) return [[path, 'same']]
  const rows: [string, string][] = [[path, 'differs']]
  for (const d of ask.plan.differs ?? []) {
    rows.push([`${path}:${side(d.field)}`, `ts=${side(d.ts)} rs=${side(d.rs)}`])
  }
  const html = ask.plan.html
  if (html && html.same === false) {
    const sides = ask.private ? 'ts=* rs=*' : `ts=${side(html.ts)} rs=${side(html.rs)}`
    rows.push([`${path}:html`, `at=${html.at ?? '?'} ${sides}`])
  }
  return rows
}
