/**
 * Switching a payment method off must not refuse the payments already started (Snapmint live,
 * 17 Dec 2026: "provider not enabled for store"). Its webhook is still taken while its keys are
 * saved and its app installed, with the same checksum check; every refusal is the same 400.
 */
import type { Db } from '@commerce/db'
import { PaymentRegistry } from '@commerce/payments'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { snapmintChecksum } from '../../../packages/payments-snapmint/src/checksum'
import { snapmintFactory } from '../../../packages/payments-snapmint/src/snapmint'

let payments: unknown
let installed = true
/** Past the checksum: what the pipeline would go on to record. */
const recorded: string[] = []

vi.mock('@commerce/core', async (importOriginal) => {
  const core = await importOriginal<typeof import('@commerce/core')>()
  return {
    ...core,
    handlePaymentWebhook: vi.fn(
      async (
        _ctx: unknown,
        provider: import('@commerce/payments').PaymentProvider,
        input: { rawBody: string; headers: Record<string, string | undefined> },
      ) => {
        const r = provider.parseWebhook(input)
        if (!r.ok) return r
        recorded.push(r.eventId)
        return {
          ok: true,
          eventId: r.eventId,
          applied: true,
          duplicate: false,
          capturedOrderId: null,
        }
      },
    ),
  }
})
vi.mock('@commerce/core/registries', () => ({
  getRegistries: () => ({ owners: {} }),
  registriesForStore: async () => ({
    payments: installed ? new PaymentRegistry().register(snapmintFactory) : new PaymentRegistry(),
  }),
}))

const { createMemoryRateLimitStore } = await import('@commerce/core')
const { paymentWebhooks } = await import('./payments')

const STORE = '7d3c1c52-0b9e-4a52-9a43-2d3c64a1f0aa'
const keys = { merchantId: '1234', merchantKey: 'mkey', merchantToken: 'mtoken', mode: 'live' }

const db = {
  transaction: (fn: (tx: unknown) => Promise<unknown>) =>
    fn({
      execute: async () => undefined,
      select: () => ({ from: () => ({ where: async () => [{ payments }] }) }),
    }),
} as unknown as Db

function post(over: { checksum_hash?: string } = {}) {
  const f = {
    status: 'success',
    order_id: 'ord1',
    order_value: '1000',
    full_name: 'A B',
    email: 'a@b.in',
  }
  const checksum_hash = snapmintChecksum(keys, {
    status: f.status,
    orderId: f.order_id,
    orderValue: f.order_value,
    fullName: f.full_name,
    email: f.email,
  })
  return paymentWebhooks(db, 'secret-secret-secret', createMemoryRateLimitStore()).request(
    `/webhooks/payments/snapmint/${STORE}`,
    { method: 'POST', body: JSON.stringify({ ...f, checksum_hash, ...over }) },
  )
}

const expectRefused = async (res: Response) => {
  expect(res.status).toBe(400)
  expect(await res.json()).toEqual({ ok: false })
  expect(recorded).toEqual([])
}

describe('webhook of a payment method that is switched off', () => {
  beforeEach(() => {
    installed = true
    recorded.length = 0
    payments = {
      enabled: ['cod'],
      inactive: { snapmint: ['snapmint'] },
      providers: { snapmint: keys },
    }
  })

  it('is taken when its checksum is right', async () => {
    const res = await post()
    expect(res.status).toBe(200)
    expect(recorded).toHaveLength(1)
  })

  it('is refused on a wrong checksum', async () => {
    await expectRefused(await post({ checksum_hash: 'a'.repeat(128) }))
  })

  it('is refused once its keys are removed', async () => {
    payments = { enabled: ['cod'], inactive: { snapmint: ['snapmint'] }, providers: {} }
    await expectRefused(await post())
  })

  it('is refused once its app is uninstalled', async () => {
    installed = false
    await expectRefused(await post())
  })
})
