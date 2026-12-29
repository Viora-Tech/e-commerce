/**
 * Inbox cart lines (`wc_chat`) parity: a browser that has chatted gets each cart change as a line
 * in its open conversation. The same steps through the TypeScript (Next's `addLineAction` /
 * `setQuantityAction` / theme `cart-add` with `chatCartLine` + `postChatCartLine`, their logic
 * copied around the real core: `customerForSession`, `hashChatToken`, `mergeGuestConversation`,
 * `postCartEvent`, `findShopperConversation`, `messageEvents`, `publishInboxEvents`) and through
 * the Rust server, each side with its own chat token, customer, session and conversations in one
 * store of the TEST database.
 *
 * Per step: both answers, both carts' lines, both sides' conversations and messages (ids, cart
 * ids and fresh times replaced by labels; seeded times compared exactly), and the realtime
 * events each side published on the local Dragonfly (`inbox:<store>`, `conv:<id>`), compared as
 * the exact text published (key order included). Run like cart.parity.test.ts.
 */
import { type ChildProcess, spawn } from 'node:child_process'
import { appendFileSync } from 'node:fs'
import {
  cartLine,
  createDb,
  customer,
  inboxConversation,
  inboxMessage,
  inventoryLevel,
  store,
  variant,
  withStore,
} from '@commerce/db'
import { resetDb } from '@commerce/db/test'
import { asc, eq, inArray, sql } from 'drizzle-orm'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { cartContent } from '../../../storefront/src/data/cart'
import { customerForSession, startCustomerSession } from '../../../../packages/core/src/accounts/auth'
import { addToCart, createCart, getCart, setLineQuantity } from '../../../../packages/core/src/cart/cart'
import { createProduct } from '../../../../packages/core/src/catalog/products'
import type { StoreContext } from '../../../../packages/core/src/context'
import { OutOfStock } from '../../../../packages/core/src/errors'
import { messageEvents } from '../../../../packages/core/src/inbox/events'
import { hashChatToken, newChatToken } from '../../../../packages/core/src/inbox/identity'
import { publishInboxEvents } from '../../../../packages/core/src/inbox/realtime'
import type { ShopperIdentity } from '../../../../packages/core/src/inbox/rules'
import {
  type CartEvent,
  findShopperConversation,
  mergeGuestConversation,
  postCartEvent,
} from '../../../../packages/core/src/inbox/shopper'
import { resolveThemeVariantId } from '../../../../packages/core/src/theme-import/data'
import { sharedRedis } from '../../../../packages/queue/src/index'

const owner = createDb(process.env.DATABASE_URL_OWNER as string)
const app = createDb(process.env.DATABASE_URL as string)
const PORT = Number(process.env.RS_CHAT_PORT ?? 4633)
const BASE = `http://127.0.0.1:${PORT}/rs/actions`
const SECRET = process.env.SETTINGS_SECRET ?? 'rs-parity-secret-not-real'
const words = cartContent.refused
/** `quantityBreaksContent.failed` (packages/blocks/src/data/quantity-breaks.ts). */
const QB_FAILED = 'Could not add these to your cart. Please try again.'
const redis = sharedRedis(process.env.REDIS_URL as string)
const sub = redis.duplicate()
const heard: { channel: string; message: string }[] = []

let rust: ChildProcess | null = null
const tally = { steps: 0, rows: 0, messages: 0, events: 0, fallbacks: 0, mismatches: 0 }

beforeAll(async () => {
  const bin = process.env.RS_BIN
  if (!bin) throw new Error('RS_BIN: path to the built storefront-rs binary')
  sub.on('message', (channel: string, message: string) => heard.push({ channel, message }))
  sub.on('pmessage', (_p: string, channel: string, message: string) => heard.push({ channel, message }))
  await sub.psubscribe('inbox:*', 'conv:*')
  rust = spawn(bin, [], {
    env: {
      ...process.env,
      DATABASE_URL: process.env.DATABASE_URL,
      DATABASE_URL_DIRECT: process.env.DATABASE_URL,
      RS_ALLOW_UNSIGNED: '1',
      SETTINGS_SECRET: SECRET,
      PORT: String(PORT),
      CACHE_SECS: '0',
      POOL: '4',
    },
    stdio: ['ignore', 'ignore', 'inherit'],
  })
  for (let i = 0; i < 300; i++) {
    const ok = await fetch(`http://127.0.0.1:${PORT}/healthz`).then(
      (r) => r.ok,
      () => false,
    )
    if (ok) return
    await new Promise((r) => setTimeout(r, 200))
  }
  throw new Error('storefront-rs did not start')
})

afterAll(async () => {
  rust?.kill()
  console.log(`CHAT CART PARITY ${JSON.stringify(tally)}`)
  if (process.env.RS_PARITY_OUT) appendFileSync(process.env.RS_PARITY_OUT, `TALLY chat ${JSON.stringify(tally)}\n`)
  sub.disconnect()
  redis.disconnect()
  await owner.$client.end()
  await app.$client.end()
})

beforeEach(async () => {
  await resetDb(owner)
  heard.length = 0
})

const inStore = <T>(storeId: string, fn: (ctx: StoreContext) => Promise<T>) =>
  withStore(app, storeId, (tx) => fn({ storeId, tx }))

// ---------- fixture ----------

async function seed() {
  const [s] = await owner.insert(store).values({ slug: 'rs', name: 'RS', apps: { installed: ['inbox'] } }).returning()
  const storeId = s?.id as string
  const make = (title: string, price: number, colours: string[] = []) =>
    inStore(storeId, ({ tx }) =>
      createProduct(tx, storeId, {
        title,
        status: 'active',
        options: colours.length ? [{ name: 'Colour', values: colours.map((value) => ({ value })) }] : [],
        variants: colours.length
          ? colours.map((c) => ({ optionValues: [c], pricePaise: price }))
          : [{ optionValues: [], pricePaise: price }],
      }),
    )
  const variantsOf = (productId: string) =>
    owner.select().from(variant).where(eq(variant.productId, productId)).orderBy(asc(variant.position))
  const p1 = await make('Glasspad "XL" — ग्लास', 99_900, ['Black', 'White'])
  const [a, b] = await variantsOf(p1)
  const p2 = await make('Sold out mouse', 49_900)
  const [m] = await variantsOf(p2)
  const ids = { storeId, v1a: a?.id as string, v1b: b?.id as string, v2: m?.id as string }
  for (const [v, onHand] of [
    [ids.v1a, 10],
    [ids.v1b, 10],
    [ids.v2, 0],
  ] as const) {
    await owner.insert(inventoryLevel).values({ storeId, variantId: v, onHand }).onConflictDoNothing()
    await owner.update(inventoryLevel).set({ onHand }).where(eq(inventoryLevel.variantId, v))
  }
  return ids
}

type Seed = Awaited<ReturnType<typeof seed>>

type Side = {
  name: 'ts' | 'rs'
  cartId: string | null
  /** The `wc_chat` cookie value ('' = an empty cookie). */
  chat: string | null
  /** The `wc_customer` session token. */
  session: string | null
  customerId: string | null
  /** Seeded conversation id → label. */
  convs: Map<string, string>
}

const newSide = (name: 'ts' | 'rs'): Side => ({ name, cartId: null, chat: newChatToken(), session: null, customerId: null, convs: new Map() })
type Pair = { ts: Side; rs: Side }
const pair = (): Pair => ({ ts: newSide('ts'), rs: newSide('rs') })

/** A signed-in shopper on each side (`<side>-shopper@x.in`), named or not. */
async function signIn(s: Seed, p: Pair, name: string | null) {
  for (const side of [p.ts, p.rs]) {
    const [c] = await owner
      .insert(customer)
      .values({ storeId: s.storeId, email: `${side.name}-shopper@x.in`, name })
      .returning()
    side.customerId = c?.id as string
    side.session = (await inStore(s.storeId, (ctx) => startCustomerSession(ctx, side.customerId as string))).token
  }
}

type ConvSeed = {
  label: string
  owner: 'guest' | 'customer'
  status: 'open' | 'closed' | 'blocked'
  /** Exact, with microseconds (a JS Date keeps whole milliseconds). */
  last: string
  unreadStaff?: number
  contactName?: string | null
  messages?: number
}

/** The same conversations on both sides, with seeded times and messages (client ids set). */
async function conversations(s: Seed, p: Pair, list: ConvSeed[]) {
  for (const side of [p.ts, p.rs]) {
    for (const c of list) {
      const guest = c.owner === 'guest'
      const [row] = await owner
        .insert(inboxConversation)
        .values({
          storeId: s.storeId,
          status: c.status,
          blockedReason: c.status === 'blocked' ? 'spam' : null,
          customerId: guest ? null : side.customerId,
          visitorKeyHash: guest ? hashChatToken(side.chat ?? '') : null,
          contactVerified: !guest,
          contactName: c.contactName ?? null,
          unreadStaff: c.unreadStaff ?? 0,
          lastMessagePreview: `${c.label} preview`,
          lastSender: 'shopper',
          lastMessageAt: sql`${c.last}::timestamptz`,
          createdAt: sql`'2026-11-01T00:00:00Z'::timestamptz`,
          updatedAt: sql`'2026-11-01T00:00:00Z'::timestamptz`,
        })
        .returning()
      side.convs.set(row?.id as string, c.label)
      for (let i = 0; i < (c.messages ?? 1); i++) {
        await owner.insert(inboxMessage).values({
          storeId: s.storeId,
          conversationId: row?.id as string,
          sender: 'shopper',
          kind: 'text',
          body: `${c.label} message ${i}`,
          clientId: `client-${c.label}-${i}`,
          createdAt: sql`'2026-11-02T00:00:00.123Z'::timestamptz`,
        })
      }
    }
  }
}

// ---------- TS: Next's actions, their logic copied ----------

/** `postChatCartLine` (apps/storefront/src/lib/inbox.ts) with `chatIdentity` / `currentCustomer`. */
async function tsPostChatCartLine(s: Seed, side: Side, event: CartEvent & { cartId: string }) {
  if (!side.chat) return
  try {
    const visitorKeyHash = hashChatToken(side.chat)
    const customerNow = side.session
      ? await inStore(s.storeId, (ctx) => customerForSession(ctx, side.session, SECRET))
      : null
    if (!visitorKeyHash && !customerNow) return
    if (visitorKeyHash && customerNow) {
      await inStore(s.storeId, (ctx) => mergeGuestConversation(ctx, { visitorKeyHash, customerId: customerNow.id }))
    }
    const who: ShopperIdentity = { customerId: customerNow?.id ?? null, visitorKeyHash }
    const posted = await inStore(s.storeId, async (ctx) => {
      const message = await postCartEvent(ctx, who, event)
      if (!message) return null
      const conversation = await findShopperConversation(ctx.tx, who)
      return conversation ? { message, conversation } : null
    })
    if (posted) await publishInboxEvents(redis, messageEvents(s.storeId, posted.conversation, posted.message))
  } catch {}
}

/** `chatCartLine` (lib/cart-actions.ts). */
async function tsChatCartLine(s: Seed, side: Side, action: CartEvent['action'], variantId: string, quantity: number, title?: string) {
  if (!side.chat) return
  const cartId = side.cartId as string
  const name =
    title ??
    (await inStore(s.storeId, (ctx) => getCart(ctx, cartId)))?.lines.find((l) => l.variantId === variantId)?.productTitle ??
    ''
  await tsPostChatCartLine(s, side, { action, variantId, title: name, quantity, cartId })
}

/** `addLineAction` (no market, no attribution cookies). */
async function tsAddLine(s: Seed, side: Side, variantId: string, quantity: number) {
  const count = Math.max(1, quantity)
  let added = 0
  try {
    side.cartId = await inStore(s.storeId, async (ctx) => {
      let id = side.cartId
      const current = id ? await getCart(ctx, id) : null
      if (!id || current?.status !== 'open') id = await createCart(ctx)
      added = await addToCart(ctx, id, variantId, count, { marketId: null })
      return id
    })
  } catch (err) {
    if (err instanceof OutOfStock) return { status: 200, body: { error: words.soldOut } }
    return { status: 500, body: null }
  }
  if (added < 1) return { status: 200, body: { error: words.atMost } }
  await tsChatCartLine(s, side, 'add', variantId, count)
  return { status: 200, body: {} }
}

async function lineIdOf(cartId: string | null, variantId: string) {
  if (!cartId) return null
  const rows = await owner.select({ id: cartLine.id, v: cartLine.variantId }).from(cartLine).where(eq(cartLine.cartId, cartId))
  return rows.find((r) => r.v === variantId)?.id ?? null
}

/** `setQuantityAction`. */
async function tsSetQty(s: Seed, side: Side, variantId: string, quantity: number) {
  const lineId = await lineIdOf(side.cartId, variantId)
  const cartId = side.cartId
  if (!cartId || !lineId) return { status: 200, body: {} }
  const line = side.chat
    ? (await inStore(s.storeId, (ctx) => getCart(ctx, cartId)))?.lines.find((l) => l.id === lineId)
    : undefined
  await inStore(s.storeId, (ctx) => setLineQuantity(ctx, cartId, lineId, quantity))
  if (line) await tsChatCartLine(s, side, quantity <= 0 ? 'remove' : 'quantity', line.variantId, quantity, line.productTitle)
  return { status: 200, body: {} }
}

/** The theme's `/cart/add.js` (JSON) through `addLineAction`. */
async function tsThemeAdd(s: Seed, side: Side, lines: { id: string; quantity: number }[]) {
  let reason: string | null = null
  try {
    for (const line of lines.slice(0, 20)) {
      const variantId = await inStore(s.storeId, ({ tx }) => resolveThemeVariantId(tx, line.id))
      if (!variantId) throw new Error('unknown variant')
      const r = await tsAddLine(s, side, variantId, Math.min(line.quantity, 99))
      if (r.status === 500) throw new Error('failed')
      if ('error' in (r.body as object)) {
        reason = (r.body as { error: string }).error
        break
      }
    }
  } catch {
    reason = words.failed
  }
  if (reason) return { status: 422, body: { status: 422, message: reason, description: reason } }
  return { status: 200, body: { ok: true } }
}

// ---------- Rust ----------

async function rs(side: Side, s: Seed, path: string, body: unknown, accept = 'application/json') {
  const cookies = [
    side.cartId ? `wc_cart=${side.cartId}` : null,
    side.chat !== null ? `wc_chat=${side.chat}` : null,
    side.session ? `wc_customer=${side.session}` : null,
  ].filter(Boolean)
  const res = await fetch(`${BASE}/${path}`, {
    method: 'POST',
    redirect: 'manual',
    headers: {
      'x-store-id': s.storeId,
      'content-type': 'application/json',
      accept,
      ...(cookies.length ? { cookie: cookies.join('; ') } : {}),
    },
    body: JSON.stringify(body),
  })
  const cart = res.headers.getSetCookie().find((c) => c.startsWith('wc_cart='))
  if (cart) side.cartId = cart.slice('wc_cart='.length).split(';')[0] as string
  if (res.status === 501) tally.fallbacks++
  const text = await res.text()
  let parsed: unknown = text
  try {
    parsed = JSON.parse(text)
  } catch {}
  return { status: res.status, body: res.status === 500 ? null : parsed }
}

// ---------- compare ----------

const UUID = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/gi
const ISO_MS = /"\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z"/g

/** Ids the two sides do not share, as labels (variant ids stay: one store). */
function labeller(s: Seed, side: Side) {
  const keep = new Set([s.v1a, s.v1b, s.v2, s.storeId])
  return (text: string) =>
    text.replace(UUID, (id) => {
      if (keep.has(id)) return id
      if (id === side.cartId) return 'CART'
      const label = side.convs.get(id)
      if (label) return `conv(${label})`
      if (id === side.customerId) return 'ME'
      return 'ID'
    })
}

async function rowsOf(s: Seed, side: Side) {
  const label = labeller(s, side)
  const ids = [...side.convs.keys()]
  const convs = ids.length
    ? await owner
        .select({
          id: inboxConversation.id,
          status: inboxConversation.status,
          customerId: inboxConversation.customerId,
          visitorKeyHash: inboxConversation.visitorKeyHash,
          contactVerified: inboxConversation.contactVerified,
          contactEmail: inboxConversation.contactEmail,
          contactName: inboxConversation.contactName,
          unreadStaff: inboxConversation.unreadStaff,
          unreadShopper: inboxConversation.unreadShopper,
          lastMessagePreview: inboxConversation.lastMessagePreview,
          lastSender: inboxConversation.lastSender,
          last: sql<string>`to_char(${inboxConversation.lastMessageAt} at time zone 'UTC', 'YYYY-MM-DD HH24:MI:SS.US')`,
          touched: sql<boolean>`${inboxConversation.updatedAt} > '2026-11-01T00:00:00Z'::timestamptz`,
          updatedMs: sql<boolean>`extract(microseconds from ${inboxConversation.updatedAt})::int8 % 1000 = 0`,
        })
        .from(inboxConversation)
        .where(inArray(inboxConversation.id, ids))
    : []
  const messages = ids.length
    ? await owner
        .select({
          conversationId: inboxMessage.conversationId,
          sender: inboxMessage.sender,
          kind: inboxMessage.kind,
          body: inboxMessage.body,
          payload: inboxMessage.payload,
          clientId: inboxMessage.clientId,
          storeId: inboxMessage.storeId,
          createdMs: sql<boolean>`extract(microseconds from ${inboxMessage.createdAt})::int8 % 1000 = 0`,
        })
        .from(inboxMessage)
        .where(inArray(inboxMessage.conversationId, ids))
        // Time order by the id's millisecond, then the text (seeded rows share a millisecond).
        .orderBy(sql`left(${inboxMessage.id}::text, 13)`, asc(inboxMessage.body))
    : []
  const lines = side.cartId
    ? await owner
        .select({ variantId: cartLine.variantId, quantity: cartLine.quantity, unitPricePaise: cartLine.unitPricePaise })
        .from(cartLine)
        .where(eq(cartLine.cartId, side.cartId))
    : []
  lines.sort((a, b) => a.variantId.localeCompare(b.variantId))
  const hash = side.chat ? hashChatToken(side.chat) : null
  const out = {
    lines,
    conversations: ids.map((id) => {
      const c = convs.find((r) => r.id === id)
      if (!c) return { label: side.convs.get(id), gone: true }
      return {
        label: side.convs.get(id),
        ...c,
        id: undefined,
        customerId: c.customerId === null ? null : c.customerId === side.customerId ? 'me' : 'other',
        visitorKeyHash: c.visitorKeyHash === null ? null : c.visitorKeyHash === hash ? 'me' : 'other',
        contactEmail: c.contactEmail?.replace(`${side.name}-`, '') ?? null,
      }
    }),
    messages: messages.map((m) => JSON.parse(label(JSON.stringify({ ...m, storeId: m.storeId === s.storeId })))),
  }
  tally.rows += out.lines.length + out.conversations.length
  tally.messages += out.messages.length
  return out
}

/** What this side published since the last call, as published, ids and fresh times labelled. */
async function eventsOf(s: Seed, side: Side) {
  await new Promise((r) => setTimeout(r, 150))
  const label = labeller(s, side)
  const got = heard.splice(0).map((e) => ({ channel: label(e.channel), message: label(e.message).replace(ISO_MS, '"TIME"') }))
  tally.events += got.length
  return got
}

/** One step on both sides: equal answers, rows, messages and published events. */
async function step(label: string, s: Seed, p: Pair, tsRun: () => Promise<unknown>, rsRun: () => Promise<unknown>) {
  heard.length = 0
  const a = await tsRun()
  const ea = await eventsOf(s, p.ts)
  const b = await rsRun()
  const eb = await eventsOf(s, p.rs)
  tally.steps++
  const ra = await rowsOf(s, p.ts)
  const rb = await rowsOf(s, p.rs)
  if (process.env.RS_PARITY_OUT) {
    appendFileSync(process.env.RS_PARITY_OUT, `${JSON.stringify({ label, ts: a, rs: b, events: eb.length, messages: rb.messages.length })}\n`)
  }
  try {
    expect({ answer: b, rows: rb, events: eb }, label).toEqual({ answer: a, rows: ra, events: ea })
  } catch (e) {
    tally.mismatches++
    throw e
  }
}

const add = (s: Seed, p: Pair, v: string, q: number, label = `add ${q}`) =>
  step(label, s, p, () => tsAddLine(s, p.ts, v, q), () => rs(p.rs, s, 'cart/add-line', { variantId: v, quantity: q }))
const qty = (s: Seed, p: Pair, v: string, q: number, label = `quantity ${q}`) =>
  step(
    label,
    s,
    p,
    () => tsSetQty(s, p.ts, v, q),
    async () => rs(p.rs, s, 'cart/set-quantity', { lineId: (await lineIdOf(p.rs.cartId, v)) ?? 'none', quantity: q }),
  )
const themeAdd = (s: Seed, p: Pair, lines: { id: string; quantity: number }[], label: string) =>
  step(label, s, p, () => tsThemeAdd(s, p.ts, lines), () => rs(p.rs, s, 'theme/cart-add', lines.length === 1 ? lines[0] : { items: lines }))

// ---------- scenarios ----------

describe('Inbox cart lines: Next vs Rust', () => {
  it('a guest with an open conversation: adds, merges, quantity, removal, refusals, theme adds', async () => {
    const s = await seed()
    const p = pair()
    await conversations(s, p, [
      { label: 'old closed', owner: 'guest', status: 'closed', last: '2026-11-03T10:00:00.100001Z' },
      { label: 'open', owner: 'guest', status: 'open', last: '2026-11-04T10:00:00.250999Z', unreadStaff: 2 },
    ])
    await add(s, p, s.v1a, 2)
    await add(s, p, s.v1a, 1, 'same variant again')
    await add(s, p, s.v1b, 0, 'quantity 0 counts as 1')
    await qty(s, p, s.v1a, 5)
    await qty(s, p, s.v1b, 0, 'removed')
    await qty(s, p, s.v1b, 3, 'line gone: nothing')
    await qty(s, p, s.v1a, -2, 'negative removes')
    await add(s, p, s.v2, 1, 'sold out: no line')
    await themeAdd(s, p, [{ id: s.v1a, quantity: 2 }, { id: s.v1b, quantity: 150 }], 'theme add, two lines, 99 cap')
    await themeAdd(s, p, [{ id: s.v1b, quantity: 1 }, { id: s.v2, quantity: 1 }], 'theme add, second refused')
    // `addBreakAction` posts no chat line: a chat cookie no longer hands it to Next.
    await step(
      'tier add with a chat cookie',
      s,
      p,
      async () => ({ status: 200, body: { error: QB_FAILED } }),
      () => rs(p.rs, s, 'quantity-breaks/add', { dealId: 'x', productId: 'y', lines: [] }),
    )
  })

  it('no open conversation, a short or empty cookie: no line', async () => {
    const s = await seed()
    const p = pair()
    await add(s, p, s.v1a, 1, 'never chatted (cookie only)')
    await conversations(s, p, [
      { label: 'closed', owner: 'guest', status: 'closed', last: '2026-11-03T10:00:00.5Z' },
      { label: 'blocked', owner: 'guest', status: 'blocked', last: '2026-11-05T10:00:00.5Z' },
    ])
    await add(s, p, s.v1a, 1, 'only closed and blocked threads')
    p.ts.chat = 'short-token'
    p.rs.chat = 'short-token'
    await add(s, p, s.v1b, 1, 'token too short, no session')
    p.ts.chat = ''
    p.rs.chat = ''
    await add(s, p, s.v1b, 1, 'empty cookie')
    await qty(s, p, s.v1b, 4, 'empty cookie, quantity')
  })

  it('signed in with a guest thread and an open customer thread: the guest thread moves in', async () => {
    const s = await seed()
    const p = pair()
    await signIn(s, p, 'Asha')
    await conversations(s, p, [
      { label: 'customer open', owner: 'customer', status: 'open', last: '2026-11-04T10:00:00.000001Z', unreadStaff: 1 },
      { label: 'guest open', owner: 'guest', status: 'open', last: '2026-11-06T09:00:00.999999Z', unreadStaff: 3, messages: 3 },
      { label: 'guest closed', owner: 'guest', status: 'closed', last: '2026-11-02T09:00:00Z', contactName: 'Typed name' },
      { label: 'guest blocked', owner: 'guest', status: 'blocked', last: '2026-11-01T09:00:00Z' },
    ])
    await add(s, p, s.v1a, 1, 'first add merges, then posts')
    await add(s, p, s.v1b, 2, 'second add posts only')
    await qty(s, p, s.v1a, 3)
  })

  it('signed in, no customer thread: the guest thread becomes theirs', async () => {
    const s = await seed()
    const p = pair()
    await signIn(s, p, null)
    await conversations(s, p, [{ label: 'guest open', owner: 'guest', status: 'open', last: '2026-11-06T09:00:00.123456Z' }])
    await add(s, p, s.v1a, 1)
    await qty(s, p, s.v1a, 0, 'removed')
  })

  it('the latest thread is not the open one: closed newer, then blocked newer', async () => {
    const s = await seed()
    const p = pair()
    await signIn(s, p, 'Ravi')
    await conversations(s, p, [
      { label: 'open', owner: 'customer', status: 'open', last: '2026-11-04T10:00:00Z' },
      { label: 'closed newer', owner: 'customer', status: 'closed', last: '2026-11-08T10:00:00Z', unreadStaff: 4 },
    ])
    // A short token: the session alone is the shopper (no merge).
    p.ts.chat = 'x'
    p.rs.chat = 'x'
    await add(s, p, s.v1a, 1, 'events name the closed thread')
    await conversations(s, p, [{ label: 'blocked newest', owner: 'customer', status: 'blocked', last: '2026-11-09T10:00:00Z' }])
    await add(s, p, s.v1a, 1, 'blocked newest: no shopper event')
    // The session ends: a short token and no shopper.
    await owner
      .update(customer)
      .set({ anonymisedAt: new Date() })
      .where(inArray(customer.id, [p.ts.customerId as string, p.rs.customerId as string]))
    await add(s, p, s.v1b, 1, 'erased shopper: nothing')
  })
})
