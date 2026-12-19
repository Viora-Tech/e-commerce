import { describe, expect, it } from 'vitest'
import { returnsCopy } from '@/data/returns'
import { swapLocalOrigin } from '@/lib/local-origin'
import {
  refundGateways,
  returnSteps,
  type StepAftercare,
  type StepReturn,
} from '@/lib/return-steps'
import { reasonWords, variantWords } from '@/lib/return-words'

const base: StepReturn = {
  kind: 'return',
  status: 'requested',
  resolution: null,
  restockedAt: null,
  preferredResolution: null,
  offer: null,
  feePaise: null,
  feePaidAt: null,
  refundablePaise: 5000,
}
const swap = { ...base, kind: 'exchange', preferredResolution: 'exchange' } as const
const more: StepAftercare = {
  newOrder: null,
  rules: { sendWhen: 'arrives' },
  exchange: { soldOut: false },
}
const all = () => true

describe('returnSteps', () => {
  it('offers to decide on a new request, approve first and decline last', () => {
    const { steps } = returnSteps(base, null, all)
    expect(steps[0]).toBe('approve')
    expect(steps.at(-1)).toBe('decline')
    expect(steps).not.toContain('refund')
  })

  it('refunds only an arrived return with money left, by a member who may', () => {
    const arrived = { ...base, status: 'received' } as const
    expect(returnSteps(arrived, null, all).steps).toEqual(['refund'])
    expect(returnSteps({ ...arrived, refundablePaise: 0 }, null, all).steps).toEqual([])
    expect(returnSteps(arrived, null, (p) => p !== 'orders.refund').steps).toEqual([])
  })

  it('never offers a second refund once settled', () => {
    const done = { ...base, status: 'resolved', resolution: 'refund' } as const
    expect(returnSteps(done, null, all).steps).not.toContain('refund')
  })

  it('waits for the swap before offering anything on an exchange', () => {
    expect(returnSteps(swap, null, all).steps).toEqual([])
  })

  it('sends the new item of an arrived exchange instead of a refund, once', () => {
    const arrived = { ...swap, status: 'received' } as const
    expect(returnSteps(arrived, more, all).steps).toEqual(['replace'])
    const sent = { ...more, newOrder: { id: 'o1' } }
    const after = returnSteps(arrived, sent, all).steps
    expect(after).not.toContain('replace')
    expect(after).not.toContain('refund')
  })

  it('refunds an exchange whose new item is sold out', () => {
    const arrived = { ...swap, status: 'received' } as const
    const none = { ...more, exchange: { soldOut: true } }
    expect(returnSteps(arrived, none, all).steps).toEqual(['refund'])
  })

  it('leaves a warranty claim and an open offer to the computer', () => {
    const claim = { ...base, kind: 'warranty', status: 'received' } as const
    const plan = returnSteps(claim, { ...more, exchange: null }, all)
    expect(plan.computer).toBe('warranty')
    expect(plan.steps).not.toContain('refund')
    const soldOut = { ...more, exchange: { soldOut: true } }
    const offered = returnSteps(swap, soldOut, all)
    expect(offered.computer).toBe('offer')
    expect(offered.steps).not.toContain('approve')
  })

  it('shows a member who may only read no button at all', () => {
    expect(returnSteps(base, null, () => false).steps).toEqual([])
  })
})

describe('refundGateways', () => {
  it('names real gateways once and leaves out COD, manual and imported payments', () => {
    const paid = ['razorpay', 'razorpay', 'cod', 'manual', 'shopify'].map((provider) => ({
      provider,
    }))
    expect(refundGateways(paid)).toEqual(['Razorpay'])
    expect(refundGateways([{ provider: 'gift_card' }])).toEqual(['Gift card'])
  })
})

describe('return words', () => {
  it('reads built-in, custom and warranty reasons', () => {
    const words = (reason: string) => reasonWords({ kind: 'return', reason }, returnsCopy)
    expect(words('size')).toBe('Size or fit')
    expect(words('custom:Wrong colour')).toBe('Wrong colour')
    expect(words('problem:not_on')).toBe('Does not turn on')
    expect(reasonWords({ kind: 'rto', reason: null }, returnsCopy)).toBe('Courier brought it back')
  })

  it('names the product when it has one variant', () => {
    expect(variantWords('Default', 'Arm Sleeve')).toBe('Arm Sleeve')
    expect(variantWords('L', 'Arm Sleeve')).toBe('L')
  })
})

describe('swapLocalOrigin', () => {
  it('swaps only a localhost address', () => {
    const api = 'http://192.168.1.5:3200'
    expect(swapLocalOrigin('http://localhost:3200/m/a.webp', api)).toBe(`${api}/m/a.webp`)
    expect(swapLocalOrigin('http://127.0.0.1/a.png', api)).toBe(`${api}/a.png`)
    expect(swapLocalOrigin('https://cdn.example.com/a.png', api)).toBe(
      'https://cdn.example.com/a.png',
    )
    expect(swapLocalOrigin('https://localhost.example.com/a', api)).toBe(
      'https://localhost.example.com/a',
    )
  })
})
