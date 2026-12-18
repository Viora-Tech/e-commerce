/** SOURCE OF TRUTH: merchant app new-order push — WHAT: the worker's half of the app's "New order #2481 · ₹2,499 · Asha" alert: reads the order, picks the store's members who may see orders, their signed-in phones that want it (Order alerts on, at or above their "Only orders above"), sends through Expo's push API in batches of 100 with the coin sound or silently, and drops tokens Expo says are gone / WHY: one place decides what the phone shows and who gets it; fetch is injected so it is testable without Expo, and a failure here never touches the order (it runs from the outbox, after the order committed) */
import {
  address,
  customer,
  type Db,
  order,
  outboxEvent,
  store,
  storeMember,
  withStore,
} from '@commerce/db'
import { formatMoney } from '@commerce/money'
import { and, eq } from 'drizzle-orm'
import type { OutboxPayload } from '../outbox/types'
import { memberAccess } from '../permissions/service'
import { permissions } from '../permissions/statement'
import { dropMobilePushTokens, type MobilePushDevice, mobilePushDevicesFor } from './mobile-devices'
import type { MobilePushJob } from './mobile-queue'

export const EXPO_PUSH_URL = 'https://exp.host/--/api/v2/push/send'
/** Expo takes at most 100 messages per request. */
export const EXPO_BATCH = 100

/**
 * Must match the app: `assets/sounds/order_coin.wav`, listed in app.config.ts's expo-notifications
 * `sounds`, and the Android channels the app makes (`src/lib/order-alerts.ts`).
 */
export const ORDER_SOUND = 'order_coin.wav'
export const ORDER_CHANNEL = 'orders'
export const ORDER_CHANNEL_SILENT = 'orders-silent'

/** The push's wording (English: the server does not know the phone's language). */
export const MOBILE_ORDER_PUSH_COPY = {
  title: 'New order #{number}',
  body: '{total} · {name}',
} as const

/** How long Expo / the phone's push service keeps an undelivered alert (seconds). */
const TTL_SECONDS = 6 * 60 * 60

export type ExpoMessage = {
  to: string
  title: string
  body: string
  data: {
    type: 'new_order'
    orderId: string
    storeId: string
    organizationId: string | null
    /** The phone's Sound switch, so the open app knows whether to play the coin. */
    sound: boolean
  }
  sound?: string
  channelId: string
  priority: 'high'
  ttl: number
}

type ExpoTicket =
  | { status: 'ok'; id?: string }
  | { status: 'error'; message?: string; details?: { error?: string } }

export type MobilePushDeliverDeps = {
  fetch: typeof fetch
  /** Optional Expo access token ("Enhanced security for push notifications"); never logged. */
  accessToken?: string | undefined
  log?: ((message: string, meta?: Record<string, unknown>) => void) | undefined
}

export type MobilePushDeliverResult = {
  members: number
  sent: number
  failed: number
  gone: number
}

const fill = (template: string, vars: Record<string, string | number>) =>
  template.replace(/\{(\w+)\}/g, (_, k: string) => String(vars[k] ?? ''))

/** "Asha" from "Asha Rao"; null when there is no usable name. */
export function orderFirstName(name: string | null | undefined): string | null {
  const first = name?.trim().split(/\s+/)[0]
  return first ? first : null
}

/** Title and body of the alert for one order. */
export function mobileOrderText(o: { number: number; totalPaise: number; name: string | null }) {
  const total = formatMoney(o.totalPaise)
  return {
    title: fill(MOBILE_ORDER_PUSH_COPY.title, { number: o.number }),
    body: o.name ? fill(MOBILE_ORDER_PUSH_COPY.body, { total, name: o.name }) : total,
  }
}

type Plan = {
  members: number
  text: { title: string; body: string }
  data: Omit<ExpoMessage['data'], 'sound'>
  userIds: string[]
  totalPaise: number
}

async function planFor(db: Db, job: MobilePushJob): Promise<Plan | null> {
  return withStore(db, job.storeId, async (tx) => {
    const [row] = await tx.select().from(outboxEvent).where(eq(outboxEvent.id, job.outboxId))
    if (row?.type !== 'order.placed') return null
    const orderId = (row.payload as OutboxPayload).orderId
    if (!orderId) return null
    const [o] = await tx
      .select({
        number: order.number,
        totalPaise: order.totalPaise,
        isTest: order.isTest,
        shipName: address.name,
        customerName: customer.name,
      })
      .from(order)
      .leftJoin(address, eq(address.id, order.shippingAddressId))
      .leftJoin(customer, eq(customer.id, order.customerId))
      .where(eq(order.id, orderId))
    // Test orders stay quiet, as in the web admin's push.
    if (!o || o.isTest) return null
    const [s] = await tx
      .select({ organizationId: store.organizationId })
      .from(store)
      .where(eq(store.id, job.storeId))
    const members = await tx
      .select({ userId: storeMember.userId })
      .from(storeMember)
      .where(and(eq(storeMember.storeId, job.storeId), eq(storeMember.status, 'active')))
    const userIds: string[] = []
    for (const m of members) {
      const access = await memberAccess(tx, job.storeId, m.userId)
      if (access && (access.isOwner || access.permissions.includes(permissions.ORDERS_READ))) {
        userIds.push(m.userId)
      }
    }
    const totalPaise = Number(o.totalPaise)
    return {
      members: userIds.length,
      userIds,
      totalPaise,
      text: mobileOrderText({
        number: o.number,
        totalPaise,
        name: orderFirstName(o.shipName) ?? orderFirstName(o.customerName),
      }),
      data: {
        type: 'new_order',
        orderId,
        storeId: job.storeId,
        organizationId: s?.organizationId ?? null,
      },
    }
  })
}

/** One Expo message per phone; the same phone twice (two rows, one token) gets one. */
export function expoMessages(
  devices: MobilePushDevice[],
  text: { title: string; body: string },
  data: Omit<ExpoMessage['data'], 'sound'>,
): ExpoMessage[] {
  const seen = new Set<string>()
  const out: ExpoMessage[] = []
  for (const d of devices) {
    if (seen.has(d.token)) continue
    seen.add(d.token)
    out.push({
      to: d.token,
      ...text,
      data: { ...data, sound: d.soundOn },
      ...(d.soundOn ? { sound: ORDER_SOUND } : {}),
      channelId: d.soundOn ? ORDER_CHANNEL : ORDER_CHANNEL_SILENT,
      priority: 'high',
      ttl: TTL_SECONDS,
    })
  }
  return out
}

/** Sends one batch; the tickets come back in the same order as the messages. */
async function sendBatch(
  batch: ExpoMessage[],
  deps: MobilePushDeliverDeps,
): Promise<{ tickets: ExpoTicket[] } | { error: string }> {
  try {
    const res = await deps.fetch(EXPO_PUSH_URL, {
      method: 'POST',
      headers: {
        accept: 'application/json',
        'content-type': 'application/json',
        ...(deps.accessToken ? { authorization: `Bearer ${deps.accessToken}` } : {}),
      },
      body: JSON.stringify(batch),
      signal: AbortSignal.timeout(15_000),
    })
    const json = (await res.json().catch(() => null)) as { data?: ExpoTicket[] } | null
    if (!res.ok || !Array.isArray(json?.data)) return { error: `expo ${res.status}` }
    return { tickets: json.data }
  } catch (err) {
    return { error: err instanceof Error ? err.message : String(err) }
  }
}

/**
 * Runs one app push job. Nothing to send (not a new order, a test order, nobody's phone wants
 * it) is a quiet success. Throws only when nothing was sent and something failed for a reason
 * other than a gone phone, so BullMQ retries an Expo outage but never re-sends after a partial
 * success.
 */
export async function deliverMobilePushJob(
  db: Db,
  job: MobilePushJob,
  deps: MobilePushDeliverDeps,
): Promise<MobilePushDeliverResult> {
  const plan = await planFor(db, job)
  const result: MobilePushDeliverResult = {
    members: plan?.members ?? 0,
    sent: 0,
    failed: 0,
    gone: 0,
  }
  if (!plan) return result
  const devices = await mobilePushDevicesFor(db, plan.userIds, plan.totalPaise)
  const messages = expoMessages(devices, plan.text, plan.data)
  const gone: string[] = []
  const errors: string[] = []
  for (let i = 0; i < messages.length; i += EXPO_BATCH) {
    const batch = messages.slice(i, i + EXPO_BATCH)
    const r = await sendBatch(batch, deps)
    if ('error' in r) {
      result.failed += batch.length
      errors.push(r.error)
      continue
    }
    batch.forEach((m, k) => {
      const t = r.tickets[k]
      if (t?.status === 'ok') result.sent += 1
      else if (t?.status === 'error' && t.details?.error === 'DeviceNotRegistered') {
        result.gone += 1
        gone.push(m.to)
      } else {
        result.failed += 1
        errors.push(
          t?.status === 'error' ? (t.details?.error ?? t.message ?? 'error') : 'no ticket',
        )
      }
    })
  }
  await dropMobilePushTokens(db, gone)
  if (result.failed > 0) deps.log?.('mobile push failed', { storeId: job.storeId, errors })
  if (result.sent === 0 && result.failed > 0) throw new Error(`mobile push failed: ${errors[0]}`)
  return result
}
