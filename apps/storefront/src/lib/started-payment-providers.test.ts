/** A gateway switched off leaves checkout, but the shopper's return and confirmation still find it. */
import { PaymentRegistry } from '@commerce/payments'
import { expect, it, vi } from 'vitest'
import { snapmintFactory } from '../../../../packages/payments-snapmint/src/snapmint'

vi.mock('@commerce/config', () => ({ settingsSecret: () => 'secret-secret-secret' }))
vi.mock('@commerce/core/registries', () => ({
  registriesForStore: async () => ({ payments: new PaymentRegistry().register(snapmintFactory) }),
}))

const { storePaymentProviders, storeStartedPaymentProviders } = await import('./payments')

const keys = { merchantId: '1234', merchantKey: 'mkey', merchantToken: 'mtoken', mode: 'live' }
const tx = (providers: object) =>
  ({
    select: () => ({
      from: () => ({
        where: async () => [
          { payments: { enabled: [], inactive: { snapmint: ['snapmint'] }, providers } },
        ],
      }),
    }),
  }) as never

it('never starts a payment on it, still answers for one already started', async () => {
  const off = tx({ snapmint: keys })
  expect(await storePaymentProviders(off, 's')).toEqual([])
  expect((await storeStartedPaymentProviders(off, 's')).map((p) => p.id)).toEqual(['snapmint'])
  expect(await storeStartedPaymentProviders(tx({}), 's')).toEqual([])
})
