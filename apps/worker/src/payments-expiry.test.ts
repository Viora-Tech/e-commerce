/** The minute tick asks gateways switched off since about unpaid orders and checkout drafts, while their keys are saved. */
import type { Db } from '@commerce/db'
import { type PaymentProvider, PaymentRegistry } from '@commerce/payments'
import { expect, it, vi } from 'vitest'
import { snapmintFactory } from '../../../packages/payments-snapmint/src/snapmint'

const STORE = '7d3c1c52-0b9e-4a52-9a43-2d3c64a1f0aa'
const keys = { merchantId: '1234', merchantKey: 'mkey', merchantToken: 'mtoken', mode: 'live' }
let payments: unknown
const asked: Record<string, string[]> = {}
const note =
  (job: string) => async (_db: unknown, _store: string, providers: PaymentProvider[]) => {
    asked[job] = providers.map((p) => p.id)
    return []
  }

vi.mock('@commerce/core', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@commerce/core')>()),
  expireUnpaidOrders: note('orders'),
  recoverPaidCheckoutDrafts: note('drafts'),
  queuePaymentPendingNudges: async () => 0,
  expireCheckoutDrafts: async () => 0,
}))
vi.mock('@commerce/core/registries', () => ({
  registriesForStore: async () => ({ payments: new PaymentRegistry().register(snapmintFactory) }),
}))
vi.mock('@commerce/db', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@commerce/db')>()),
  storesWithUnpaidOnlineOrders: async () => [STORE],
  storesWithOpenCheckoutDrafts: async () => [STORE],
  storesWithExpiredDraftHolds: async () => [],
  storesWithExpiredExchangeHolds: async () => [],
  storesWithPayOnlineRequests: async () => [],
  storesWithPendingCodChecks: async () => [],
  storesWithPendingManualOrders: async () => [],
  withStore: async (_db: unknown, _store: string, fn: (tx: unknown) => Promise<unknown>) =>
    fn({ select: () => ({ from: () => ({ where: async () => [{ payments }] }) }) }),
}))

const { createUnpaidOrderExpiry } = await import('./payments-expiry')
const tick = () =>
  createUnpaidOrderExpiry({} as Db, { settingsSecret: 'secret-secret-secret' }).run()

it('asks a switched-off gateway about both, and one without keys about neither', async () => {
  payments = {
    enabled: ['cod'],
    inactive: { snapmint: ['snapmint'] },
    providers: { snapmint: keys },
  }
  await tick()
  expect(asked).toEqual({ orders: ['snapmint'], drafts: ['snapmint'] })

  payments = { enabled: ['cod'], inactive: { snapmint: ['snapmint'] }, providers: {} }
  await tick()
  expect(asked).toEqual({ orders: [], drafts: [] })
})
