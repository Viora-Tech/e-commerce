import type { ShopperRequest } from '@commerce/core'
import { expect, it } from 'vitest'
import { aftercareContent } from '@/data/aftercare'
import { requestNow } from './request-now'

const asked = { kind: 'exchange', status: 'requested', offer: null } as ShopperRequest
const date = () => '24 Dec 2026'

it('an offer waiting for the shopper asks them to answer, not to wait for the shop', () => {
  const offer = { choice: 'variant', variant: 'L / Red', expectedOn: null } as const
  expect(requestNow(asked, date).title).toBe(aftercareContent.now.requested[0])
  expect(requestNow({ ...asked, offer }, date).title).toBe(aftercareContent.now.offer[0])
})
