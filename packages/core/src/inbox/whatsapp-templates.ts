/** SOURCE OF TRUTH: what Inbox fills a WhatsApp template with — WHAT: `inboxTemplateFacts`, the customer's first and full name, their latest order number (only for staff who may read orders) and the store's name, for one conversation / WHY: the template picker suggests values from it once the 24-hour window has closed, and staff should not have to look the order up by hand */
import { customer, inboxConversation, order, store } from '@commerce/db'
import { and, desc, eq, sql } from 'drizzle-orm'
import type { StoreContext } from '../context'
import { InboxError } from './messages'
import type { TemplateFacts } from './whatsapp-template-fill'

const firstWord = (name: string) => name.trim().split(/\s+/)[0] ?? ''

/**
 * The facts a template's values are suggested from. The name comes from the linked customer,
 * else the name WhatsApp gave the contact; the order number only when `ordersAllowed`.
 */
export async function inboxTemplateFacts(
  ctx: StoreContext,
  conversationId: string,
  opts: { ordersAllowed: boolean },
): Promise<TemplateFacts> {
  const [c] = await ctx.tx
    .select({
      customerId: inboxConversation.customerId,
      contactName: inboxConversation.contactName,
    })
    .from(inboxConversation)
    .where(eq(inboxConversation.id, conversationId))
  if (!c) throw new InboxError('INBOX_NOT_FOUND', 'Conversation not found', ctx.storeId)
  const [s] = await ctx.tx.select({ name: store.name }).from(store).where(eq(store.id, ctx.storeId))
  let fullName = c.contactName?.trim() ?? ''
  let orderNumber = ''
  if (c.customerId) {
    const [found] = await ctx.tx
      .select({ name: customer.name })
      .from(customer)
      .where(eq(customer.id, c.customerId))
    if (found?.name?.trim()) fullName = found.name.trim()
    if (opts.ordersAllowed) {
      const [latest] = await ctx.tx
        .select({ number: order.number })
        .from(order)
        .where(and(eq(order.customerId, c.customerId), sql`${order.status} <> 'draft'`))
        .orderBy(desc(order.placedAt))
        .limit(1)
      if (latest) orderNumber = `#${latest.number}`
    }
  }
  return { firstName: firstWord(fullName), fullName, orderNumber, storeName: s?.name ?? '' }
}
