import type { SignedInCustomer } from '@commerce/core'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const captureCartContact = vi.hoisted(() => vi.fn())
vi.mock('@commerce/core', () => ({ captureCartContact }))
vi.mock('@commerce/db', () => ({
  withStore: (_db: unknown, _id: string, fn: (tx: unknown) => unknown) => fn({}),
}))
vi.mock('@commerce/observability/logging', () => ({ logger: { warn: vi.fn() } }))
vi.mock('./db', () => ({ db: () => ({}) }))

const { saveAccountContact } = await import('./account-contact')

const asha = {
  id: 'cus_1',
  email: 'asha@example.com',
  phone: '+919876543210',
  name: 'Asha Verma',
  acceptsMarketing: false,
  acceptsWhatsapp: false,
  acceptsSms: false,
} satisfies SignedInCustomer

beforeEach(() => {
  captureCartContact.mockReset()
})

describe('saveAccountContact', () => {
  it('puts the account’s contact on the cart, only where there is none, and no consent', async () => {
    await saveAccountContact('s1', 'cart1', asha)
    expect(captureCartContact).toHaveBeenCalledExactlyOnceWith(
      { storeId: 's1', tx: {} },
      'cart1',
      { email: 'asha@example.com', phone: '9876543210', name: 'Asha Verma' },
      { onlyIfEmpty: true },
    )
  })

  it('saves a mobile-only account', async () => {
    await saveAccountContact('s1', 'cart1', { ...asha, email: null, name: null })
    expect(captureCartContact.mock.calls[0]?.[2]).toEqual({ phone: '9876543210' })
  })

  it('saves nothing for staff signed in as the customer, or an account with no contact', async () => {
    await saveAccountContact('s1', 'cart1', { ...asha, impersonatedBy: 'staff_1' })
    await saveAccountContact('s1', 'cart1', { ...asha, email: null, phone: null })
    expect(captureCartContact).not.toHaveBeenCalled()
  })

  it('never throws: checkout works without it', async () => {
    captureCartContact.mockRejectedValue(new Error('db'))
    await expect(saveAccountContact('s1', 'cart1', asha)).resolves.toBeUndefined()
  })
})
