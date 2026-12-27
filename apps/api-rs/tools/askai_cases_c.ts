/**
 * Ask AI sweep cases, helper C: the five propose tools and the approval flow in
 * `src/procs/askai_actions*.rs`. Each case is the fake model calling `tool` with `input` (plus
 * `extraCalls` in the same step), then `then` on each side's own proposal: approve, cancel,
 * approve + undo, or revise + approve. Cases run in order on shared data: a proposal left open
 * stays open, so a case repeated right after an open one exercises "already requested".
 * `setup` runs as the postgres owner on both copies; fixtures use fixed ids (prefix
 * a5c00000-…, handles askc-*), `on conflict do nothing`, and are never removed. Staff cases run
 * last: one ticks "Needs approval" on orders.write for the staff role and leaves it ticked.
 */
export type AskActionCase = {
  name: string
  tool: string
  input: Record<string, unknown>
  setup?: string[]
  then?: 'approve' | 'cancel' | 'undo' | { revise: true; changes: Record<string, string | number | null> }
  role?: 'owner' | 'staff'
  extraCalls?: { tool: string; input: Record<string, unknown> }[]
}

const S = `(select id from store where slug = 'waimers')`
const id = (n: string) => `'a5c00000-0000-7000-8000-${n.padStart(12, '0')}'`

/** A product with a tag, and one with 205 variants (more than the 200 a price change allows). */
const FIX: string[] = [
  `insert into product (id, store_id, handle, title, status, tags) values
    (${id('101')}, ${S}, 'askc-tagged-pad', 'AskC Tagged Pad', 'active', array['askc-sale']),
    (${id('102')}, ${S}, 'askc-many-sizes', 'AskC Many Sizes Mat', 'active', array['askc-many'])
   on conflict (id) do nothing`,
  `insert into variant (id, store_id, product_id, title, position, price_paise) values
    (${id('201')}, ${S}, ${id('101')}, 'Default', 0, 149950)
   on conflict (id) do nothing`,
  `insert into variant (id, store_id, product_id, title, position, price_paise)
    select ('a5c00000-0000-7000-8001-' || lpad(g::text, 12, '0'))::uuid, ${S}, ${id('102')}, 'Size ' || g, g, 100000 + g * 100
    from generate_series(1, 205) g
   on conflict (id) do nothing`,
]

/** "Needs approval" ticked on orders.write for the staff role. */
const STAFF_TICK = `insert into role_approval (id, store_id, role_id, permission)
  select ${id('301')}, ${S}, r.id, 'orders.write' from role r where r.store_id = ${S} and r.slug = 'staff'
  on conflict do nothing`

export const CASES_C: AskActionCase[] = [
  // ---- proposeDiscount ----
  { name: 'percent off everything', tool: 'proposeDiscount', input: { code: 'ASKC10', value: 10 }, setup: FIX, then: 'undo' },
  { name: 'amount off a collection, dates', tool: 'proposeDiscount', input: { code: 'askc-pads', type: 'amount', value: 250.5, appliesTo: 'collections', collections: ['Glasspads'], startsOn: '2027-01-05', endsOn: '2027-01-31', usageLimit: 100, minimumOrderRupees: 1999 }, then: 'approve' },
  { name: 'free shipping, first order only', tool: 'proposeDiscount', input: { code: 'ASKCSHIP', type: 'freeShipping', firstTimeOnly: true }, then: 'cancel' },
  { name: 'products by handle', tool: 'proposeDiscount', input: { code: 'ASKCPROD', value: 15, appliesTo: 'products', products: ['hoshino', 'Phantom', 'kurosun-shogun'] }, then: { revise: true, changes: { code: 'ASKCPROD2', value: '20' } } },
  { name: 'revise: code too short', tool: 'proposeDiscount', input: { code: 'ASKCREV', value: 5 }, then: { revise: true, changes: { code: 'A', value: -3 } } },
  { name: 'revise: blank code', tool: 'proposeDiscount', input: { code: 'ASKCREV2', value: 5 }, then: { revise: true, changes: { code: '' } } },
  { name: 'unknown collection', tool: 'proposeDiscount', input: { code: 'ASKCNOPE', value: 10, appliesTo: 'collections', collections: ['No such collection'] } },
  { name: 'percent over 90', tool: 'proposeDiscount', input: { code: 'ASKCBIG', value: 95 } },
  { name: 'end before start', tool: 'proposeDiscount', input: { code: 'ASKCDATE', value: 10, startsOn: '2027-02-10', endsOn: '2027-02-01' } },
  { name: 'rolled-over day (30 Feb)', tool: 'proposeDiscount', input: { code: 'ASKCFEB', value: 10, startsOn: '2027-02-30' }, then: 'approve' },
  { name: 'code with a space', tool: 'proposeDiscount', input: { code: 'ASKC 10', value: 10 } },
  { name: 'code already used (approve fails)', tool: 'proposeDiscount', input: { code: 'ASKC10', value: 12 }, then: 'approve' },
  { name: 'same code open twice (first)', tool: 'proposeDiscount', input: { code: 'ASKCTWIN', value: 7 } },
  { name: 'same code open twice (already requested)', tool: 'proposeDiscount', input: { code: 'ASKCTWIN', value: 7 }, then: 'cancel' },

  // ---- proposeCollection ----
  { name: 'new from search', tool: 'proposeCollection', input: { title: 'AskC Glass picks', search: 'glasspad', limit: 5, description: 'Fast glass pads.\n\nHand picked.' }, then: 'undo' },
  { name: 'new from named products', tool: 'proposeCollection', input: { title: 'AskC Named', products: ['hoshino', 'phantom', 'claw-aquila-speed', 'missing-handle'] }, then: 'approve' },
  { name: 'add to manual collection', tool: 'proposeCollection', input: { title: 'Best sellers', collection: 'best-sellers', products: ['dysphoria-nico-glasspad', 'kurosun-shogun'] }, then: 'undo' },
  { name: 'add to automatic collection', tool: 'proposeCollection', input: { title: 'x', collection: 'Pulsar', products: ['hoshino'] } },
  { name: 'by tag', tool: 'proposeCollection', input: { title: 'AskC Sale', tag: 'askc-sale' }, then: { revise: true, changes: { title: 'AskC Sale picks', limit: 3 } } },
  { name: 'revise: bad limit', tool: 'proposeCollection', input: { title: 'AskC Limit', search: 'pad', limit: 2 }, then: { revise: true, changes: { limit: 1.5 } } },
  { name: 'nothing found', tool: 'proposeCollection', input: { title: 'AskC Empty', search: 'zzzz-nothing' } },
  { name: 'unknown collection to add to', tool: 'proposeCollection', input: { title: 'x', collection: 'nope-nope', products: ['hoshino'] } },

  // ---- proposePriceChange ----
  { name: 'collection +5% nine', tool: 'proposePriceChange', input: { percent: 5, collection: 'Talongames', rounding: 'nine' }, then: 'undo' },
  { name: 'tag -10% whole', tool: 'proposePriceChange', input: { percent: -10, tag: 'askc-sale', rounding: 'whole' }, then: 'approve' },
  { name: 'named products, keep paise', tool: 'proposePriceChange', input: { percent: 3.5, products: ['hoshino', 'Phantom'], rounding: 'none' }, then: { revise: true, changes: { percent: '7' } } },
  { name: 'search', tool: 'proposePriceChange', input: { percent: 1, search: 'infp' }, then: 'cancel' },
  { name: 'more than 200 variants', tool: 'proposePriceChange', input: { percent: 5, tag: 'askc-many' } },
  { name: 'percent out of range', tool: 'proposePriceChange', input: { percent: -80, tag: 'askc-sale' } },
  { name: 'no filter', tool: 'proposePriceChange', input: { percent: 5 } },
  { name: 'unknown collection', tool: 'proposePriceChange', input: { percent: 5, collection: 'No such' } },
  { name: 'revise: blank percent', tool: 'proposePriceChange', input: { percent: 2, collection: 'pulsar' }, then: { revise: true, changes: { percent: '' } } },

  // ---- proposeProductUpdate ----
  { name: 'seo + title', tool: 'proposeProductUpdate', input: { product: 'hoshino', seoTitle: 'Hoshino glass mousepad | Waimers', seoDescription: 'A smooth, fast glass mousepad for FPS players, with a stitched-free edge and a coating that stays consistent.' }, then: 'undo' },
  { name: 'description + tags', tool: 'proposeProductUpdate', input: { product: 'askc-tagged-pad', description: 'Soft cloth pad.\n\n- 4 mm foam\n- Stitched edges', addTags: ['askc-new', ' cloth '], removeTags: ['askc-sale'] }, then: 'undo' },
  { name: 'by exact title', tool: 'proposeProductUpdate', input: { product: 'Kurosun Shogun', title: 'Kurosun Shogun Gaming Mousepad' }, then: { revise: true, changes: { title: 'Kurosun Shogun Mousepad', seoTitle: 'Kurosun Shogun' } } },
  { name: 'revise: description too long', tool: 'proposeProductUpdate', input: { product: 'phantom', seoTitle: 'Phantom mousepad' }, then: { revise: true, changes: { description: 'x'.repeat(5001) } } },
  { name: 'unknown product', tool: 'proposeProductUpdate', input: { product: 'no-such-product', title: 'x' } },
  { name: 'nothing to change', tool: 'proposeProductUpdate', input: { product: 'hoshino' } },

  // ---- proposeOrderNote ----
  { name: 'note on #72', tool: 'proposeOrderNote', input: { order: 72, text: 'Customer asked for a gift wrap.' }, then: 'approve' },
  { name: 'note: undo refused', tool: 'proposeOrderNote', input: { order: 71, text: 'Call before delivery.' }, then: 'undo' },
  { name: 'note revise', tool: 'proposeOrderNote', input: { order: 70, text: 'First note' }, then: { revise: true, changes: { text: '  Better note  ' } } },
  { name: 'note revise: blank text', tool: 'proposeOrderNote', input: { order: 69, text: 'Note' }, then: { revise: true, changes: { text: '   ' } } },
  { name: 'unknown order', tool: 'proposeOrderNote', input: { order: 999999, text: 'x' } },

  // ---- three per message ----
  {
    name: 'four in one message (fourth refused)',
    tool: 'proposeOrderNote',
    input: { order: 68, text: 'One' },
    extraCalls: [
      { tool: 'proposeOrderNote', input: { order: 67, text: 'Two' } },
      { tool: 'proposeOrderNote', input: { order: 66, text: 'Three' } },
      { tool: 'proposeOrderNote', input: { order: 65, text: 'Four' } },
    ],
    then: 'approve',
  },
  { name: 'problem does not use a slot', tool: 'proposeOrderNote', input: { order: 999998, text: 'x' }, extraCalls: [{ tool: 'proposeOrderNote', input: { order: 64, text: 'a' } }, { tool: 'proposeOrderNote', input: { order: 63, text: 'b' } }, { tool: 'proposeOrderNote', input: { order: 62, text: 'c' } }] },

  // ---- staff (runs last; the tick stays) ----
  { name: 'staff: note, no tick, executes', tool: 'proposeOrderNote', input: { order: 61, text: 'Staff note' }, role: 'staff', then: 'approve' },
  { name: 'staff: discount tool not allowed', tool: 'proposeDiscount', input: { code: 'ASKCSTAFF', value: 5 }, role: 'staff' },
  { name: 'staff: Needs approval tick sends to Approvals', tool: 'proposeOrderNote', input: { order: 60, text: 'Needs a second look' }, role: 'staff', setup: [STAFF_TICK], then: 'approve' },
  { name: 'staff: same note again (waiting in Approvals)', tool: 'proposeOrderNote', input: { order: 60, text: 'Needs a second look' }, role: 'staff', then: 'approve' },
]
