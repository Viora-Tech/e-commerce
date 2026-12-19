/** SOURCE OF TRUTH: test copy tests — WHAT: "Send a test copy to me" goes to the staff address only and records nothing / WHY: a test must never reach the customer */
import { createDb, notification, order, store, withStore } from '@commerce/db'
import { resetDb } from '@commerce/db/test'
import type { Message, NotificationChannel } from '@commerce/notifications'
import { eq } from 'drizzle-orm'
import { afterAll, beforeEach, describe, expect, it } from 'vitest'
import { deliverTestCopy } from './deliver-test-copy'
import { builtInNotificationRegistry } from './settings'

/** "Send a test copy to me" (owner, 29 Nov 2026): the staff address only, nothing recorded. */

const owner = createDb(process.env.DATABASE_URL_OWNER as string)
const app = createDb(process.env.DATABASE_URL as string)
const registry = builtInNotificationRegistry()

beforeEach(async () => {
  await resetDb(owner)
})
afterAll(async () => {
  await owner.$client.end()
  await app.$client.end()
})

function recorder(
  id: string,
  requires: 'email' | 'phone',
): NotificationChannel & { sent: Message[] } {
  return {
    id,
    label: id,
    requires,
    sent: [],
    async send(m) {
      this.sent.push(m)
      return { ok: true, providerRef: `${id}_1` }
    },
  }
}

async function seedOrder() {
  const [s] = await owner.insert(store).values({ slug: 'w', name: 'Waimers' }).returning()
  const [o] = await owner
    .insert(order)
    .values({
      storeId: s?.id as string,
      number: 7,
      status: 'open',
      subtotalPaise: 199900,
      totalPaise: 199900,
      paymentMethod: 'cod',
      email: 'asha@example.com',
      phone: '919876543210',
    })
    .returning()
  return { storeId: s?.id as string, orderId: o?.id as string }
}

describe('deliverTestCopy', () => {
  it('sends only to the staff address, by email only, and writes no notification row', async () => {
    const { storeId, orderId } = await seedOrder()
    const email = recorder('ses', 'email')
    const whatsapp = recorder('whatsapp', 'phone')
    const results = await withStore(app, storeId, (tx) =>
      deliverTestCopy(
        { storeId, tx },
        { orderId, template: 'document_copy', to: 'staff@example.com' },
        {
          registry,
          settingsSecret: 'test-settings-secret',
          channels: [email, whatsapp],
          data: { documentLabel: 'test copy of tax invoice INV/26-27/1' },
          extras: async () => ({
            links: [],
            attachments: [
              { filename: 'a.pdf', contentType: 'application/pdf', content: new Uint8Array([1]) },
            ],
          }),
        },
      ),
    )
    expect(results).toEqual([
      { channel: 'ses', to: 'staff@example.com', ok: true, error: undefined },
    ])
    expect(whatsapp.sent).toEqual([])
    expect(email.sent).toHaveLength(1)
    expect(email.sent[0]?.to).toEqual({ email: 'staff@example.com' })
    expect(JSON.stringify(email.sent[0]?.to)).not.toContain('asha')
    expect(email.sent[0]?.data.documentLabel).toBe('test copy of tax invoice INV/26-27/1')
    expect(email.sent[0]?.attachments).toHaveLength(1)
    expect(
      await owner.select().from(notification).where(eq(notification.orderId, orderId)),
    ).toEqual([])
  })
})
