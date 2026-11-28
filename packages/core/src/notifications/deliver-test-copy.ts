/** SOURCE OF TRUTH: test copies of an order email
 * WHAT:  Sends one order email (for example an invoice PDF's `document_copy`) only to a staff
 *        member's own address, through the store's email channels, and records nothing.
 * WHY:   Staff check what an invoice email and its PDF look like without the buyer ever getting
 *        it (owner, 29 Nov 2026: "Send a test copy to me"). No `notification` row is written, so
 *        the order shows no "sent to buyer" message and a later real send is never skipped.
 * WHERE: the worker's `ctx.notifyTestCopy` for app jobs (apps/worker/src/app-events.ts); the GST
 *        invoices `email` job with `testTo` (packages/plugin-gst-invoices/src/email-documents.ts).
 */
import type { TemplateId } from '@commerce/notifications'
import type { StoreContext } from '../context'
import { storefrontOriginFor } from '../domains/origin'
import { buildTemplateData, channelsFor, type DeliverOptions, type DeliveryResult } from './deliver'

/**
 * The order's email for `input.template`, built from the order like the real one, sent to
 * `input.to` alone. Only email channels; never the buyer's address or phone, never logged on
 * the order, and sent even when the merchant switched the message off for buyers.
 */
export async function deliverTestCopy(
  ctx: StoreContext,
  input: { orderId: string; template: TemplateId; to: string },
  opts: DeliverOptions,
): Promise<DeliveryResult[]> {
  const to = input.to.trim()
  if (!to) return []
  const storefrontUrl = opts.storefrontUrl
    ? await storefrontOriginFor(ctx.tx, ctx.storeId, opts.storefrontUrl)
    : undefined
  const built = await buildTemplateData(ctx, input.orderId, storefrontUrl, opts.settingsSecret)
  if (!built) return []
  const extras = opts.extras ? await opts.extras(input) : null
  const data = {
    ...built.data,
    ...opts.data,
    ...(extras?.links.length ? { links: extras.links } : {}),
  }
  const attachments = extras?.attachments.length ? extras.attachments : undefined
  const results: DeliveryResult[] = []
  for (const channel of await channelsFor(ctx, opts)) {
    if (channel.requires !== 'email') continue
    const r = await channel.send({ to: { email: to }, template: input.template, data, attachments })
    results.push({ channel: channel.id, to, ok: r.ok, error: r.ok ? undefined : r.error })
  }
  return results
}
