/** SOURCE OF TRUTH: warranty claim thread — WHAT: the back-and-forth messages between the shop and the customer on one warranty claim (0322), the claim's own status changes shown between them, unread counts per side, and the email to the customer when the shop writes / WHY: the customer can follow and answer the claim on its page instead of by email; status lines come from the claim's step times, so nothing is stored twice */
import { claimMessage, order, returnRequest } from '@commerce/db'
import { and, asc, count, eq, isNull, ne } from 'drizzle-orm'
import type { StoreContext } from '../context'
import { insertOutboxEvent } from '../outbox/write'
import {
  CLAIM_UNANSWERED_MAX,
  ClaimMessageBodySchema,
  type ClaimSide,
  type ClaimThreadEntry,
  type ClaimViewer,
  claimStatusLines,
} from './claim-message-rules'
import { ReturnNotAllowed } from './service'

export * from './claim-message-rules'

/** The claim, only when it is a warranty claim of this store (and the customer's own). */
async function claimFor(ctx: StoreContext, claimId: string, viewer: ClaimViewer) {
  const [r] = await ctx.tx
    .select({
      id: returnRequest.id,
      orderId: returnRequest.orderId,
      status: returnRequest.status,
      resolution: returnRequest.resolution,
      approvedAt: returnRequest.approvedAt,
      rejectedAt: returnRequest.rejectedAt,
      receivedAt: returnRequest.receivedAt,
      resolvedAt: returnRequest.resolvedAt,
      sentBackAt: returnRequest.sentBackAt,
      customerId: order.customerId,
    })
    .from(returnRequest)
    .innerJoin(order, eq(order.id, returnRequest.orderId))
    .where(
      and(
        eq(returnRequest.storeId, ctx.storeId),
        eq(returnRequest.id, claimId),
        eq(returnRequest.kind, 'warranty'),
      ),
    )
  // A customer asking about someone else's claim hears the same as for one that is not there.
  if (!r || (viewer.side === 'customer' && r.customerId !== viewer.customerId)) {
    throw new ReturnNotAllowed('Claim not found', ctx.storeId)
  }
  return r
}

const other = (side: ClaimSide): ClaimSide => (side === 'shop' ? 'customer' : 'shop')

/** The thread, oldest first, with how many messages from the other side this viewer has not read. */
export async function claimThread(ctx: StoreContext, claimId: string, viewer: ClaimViewer) {
  const r = await claimFor(ctx, claimId, viewer)
  const rows = await ctx.tx
    .select()
    .from(claimMessage)
    .where(and(eq(claimMessage.storeId, ctx.storeId), eq(claimMessage.claimId, claimId)))
    .orderBy(asc(claimMessage.createdAt))
  const readAt = (m: (typeof rows)[number]) =>
    viewer.side === 'shop' ? m.readByShopAt : m.readByCustomerAt
  const messages: ClaimThreadEntry[] = rows.map((m) => ({
    kind: 'message',
    id: m.id,
    author: m.author,
    // The team member's id is never handed out: the customer sees "the shop".
    body: m.body,
    at: m.createdAt,
    unread: m.author === other(viewer.side) && readAt(m) === null,
  }))
  const statuses: ClaimThreadEntry[] = claimStatusLines(r).map((s) => ({ kind: 'status', ...s }))
  const entries = [...messages, ...statuses].sort((a, b) => a.at.getTime() - b.at.getTime())
  return {
    entries,
    unread: messages.filter((m) => m.kind === 'message' && m.unread).length,
  }
}

/**
 * Write on a claim's thread. A shop message emails the customer (`claim_message`); a customer
 * message shows as unread to the team (the dot in Orders → Returns). A customer may send a few
 * messages in a row; after that they wait for the shop's answer.
 */
export async function sendClaimMessage(
  ctx: StoreContext,
  claimId: string,
  input: { body: string } & (
    | { side: 'shop'; staffUserId?: string | null | undefined }
    | { side: 'customer'; customerId: string }
  ),
) {
  const body = ClaimMessageBodySchema.parse(input.body)
  const viewer: ClaimViewer =
    input.side === 'customer'
      ? { side: 'customer', customerId: input.customerId }
      : { side: 'shop' }
  const r = await claimFor(ctx, claimId, viewer)
  if (input.side === 'customer') {
    const [waiting] = await ctx.tx
      .select({ n: count() })
      .from(claimMessage)
      .where(
        and(
          eq(claimMessage.storeId, ctx.storeId),
          eq(claimMessage.claimId, claimId),
          eq(claimMessage.author, 'customer'),
          isNull(claimMessage.readByShopAt),
        ),
      )
    if (Number(waiting?.n ?? 0) >= CLAIM_UNANSWERED_MAX) {
      throw new ReturnNotAllowed(
        'Please wait for the shop to answer before you write again.',
        ctx.storeId,
      )
    }
  }
  const now = new Date()
  const [row] = await ctx.tx
    .insert(claimMessage)
    .values({
      storeId: ctx.storeId,
      claimId,
      author: input.side,
      staffUserId: input.side === 'shop' ? (input.staffUserId ?? null) : null,
      body,
      // Your own message is read by you.
      ...(input.side === 'shop' ? { readByShopAt: now } : { readByCustomerAt: now }),
    })
    .returning()
  if (!row) throw new ReturnNotAllowed('The message was not saved.', ctx.storeId)
  if (input.side === 'shop') {
    // Answering is reading: the customer's earlier messages stop counting as unread.
    await markClaimRead(ctx, claimId, { side: 'shop' })
    await insertOutboxEvent(ctx.tx, ctx.storeId, 'return.message_sent', {
      orderId: r.orderId,
      returnId: claimId,
      custom: { message: body },
      requires: 'email',
    })
  }
  return { id: row.id, author: row.author, body: row.body, at: row.createdAt }
}

/** The viewer opened the thread: the other side's messages are read. */
export async function markClaimRead(ctx: StoreContext, claimId: string, viewer: ClaimViewer) {
  await claimFor(ctx, claimId, viewer)
  const now = new Date()
  if (viewer.side === 'shop') {
    await ctx.tx
      .update(claimMessage)
      .set({ readByShopAt: now })
      .where(
        and(
          eq(claimMessage.storeId, ctx.storeId),
          eq(claimMessage.claimId, claimId),
          ne(claimMessage.author, 'shop'),
          isNull(claimMessage.readByShopAt),
        ),
      )
    return
  }
  await ctx.tx
    .update(claimMessage)
    .set({ readByCustomerAt: now })
    .where(
      and(
        eq(claimMessage.storeId, ctx.storeId),
        eq(claimMessage.claimId, claimId),
        ne(claimMessage.author, 'customer'),
        isNull(claimMessage.readByCustomerAt),
      ),
    )
}

/** The customer's claim page, where the email's button lands (signed in; the page asks if not). */
export async function claimPageUrl(
  ctx: StoreContext,
  claimId: string,
  origin: string,
): Promise<string | null> {
  const [r] = await ctx.tx
    .select({ number: returnRequest.number, orderNumber: order.number })
    .from(returnRequest)
    .innerJoin(order, eq(order.id, returnRequest.orderId))
    .where(and(eq(returnRequest.storeId, ctx.storeId), eq(returnRequest.id, claimId)))
  if (!r) return null
  return `${origin.replace(/\/$/, '')}/account/orders/${r.orderNumber}/requests/${r.number}`
}
