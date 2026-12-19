/** SOURCE OF TRUTH: started payments tests — Switching a gateway off stops new payments, never one already started: its webhook, return and status check still resolve. */
import type { PaymentProviderFactory, PaymentRegistry } from '@commerce/payments'
import { describe, expect, it } from 'vitest'
import { deactivateGateway, withKeySet } from './modes'
import {
  builtInPaymentRegistry,
  encryptPaymentSettings,
  type PaymentSettings,
  parsePaymentSettings,
  resolvePaymentProviders,
  resolveStartedPaymentProviders,
} from './settings'

const secret = 'test-settings-secret'

/** A gateway that needs a key, or borrows another's. */
const gateway = (id: string, credentialsFrom?: string): PaymentProviderFactory<{ key: string }> =>
  ({
    id,
    label: id,
    fields: [{ key: 'keySecret', label: 'Key', secret: true }],
    credentialsFrom,
    validateConfig: (raw: unknown) => {
      const key = (raw as { keySecret?: string }).keySecret
      return key ? { ok: true, config: { key } } : { ok: false, errors: ['keySecret is required'] }
    },
    create: ({ key }: { key: string }) => ({ id, label: key }),
  }) as unknown as PaymentProviderFactory<{ key: string }>

const registry = (...extra: PaymentProviderFactory<{ key: string }>[]): PaymentRegistry => {
  const r = builtInPaymentRegistry()
  for (const f of extra) r.register(f)
  return r
}
const all = registry(gateway('snapmint'), gateway('cashfree'), gateway('cashfree_upi', 'cashfree'))

const saved = (s: Partial<PaymentSettings>) =>
  encryptPaymentSettings(parsePaymentSettings({ enabled: ['cod'], ...s }), secret, all)
const started = (s: PaymentSettings, r = all) => resolveStartedPaymentProviders(r, s, secret)
const ids = (r: { providers: { id: string }[] }) => r.providers.map((p) => p.id)

describe('resolveStartedPaymentProviders', () => {
  it('keeps answering for a gateway switched off with its keys saved, which checkout does not offer', () => {
    const on = saved({
      enabled: ['cod', 'snapmint'],
      providers: { snapmint: { keySecret: 'k1' } },
    })
    const off = deactivateGateway(on, 'snapmint', ['snapmint'])
    expect(ids(resolvePaymentProviders(all, off, secret))).toEqual(['cod'])
    expect(ids(started(off))).toEqual(['cod', 'snapmint'])
    // With the same saved keys, so signatures are checked as before.
    expect(started(off).providers[1]?.label).toBe('k1')
  })

  it('also for a gateway dropped from `enabled` without the switch (its methods turned off)', () => {
    const s = saved({ providers: { cashfree: { keySecret: 'k2' } } })
    expect(ids(resolvePaymentProviders(all, s, secret))).toEqual(['cod'])
    // And the method that runs on its keys.
    expect(ids(started(s))).toEqual(['cod', 'cashfree', 'cashfree_upi'])
  })

  it('puts the gateways that are on first, unchanged and once each', () => {
    const s = saved({
      enabled: ['cashfree_upi', 'cod'],
      providers: { cashfree: { keySecret: 'k' }, snapmint: { keySecret: 'k' } },
      inactive: { snapmint: ['snapmint'] },
    })
    expect(ids(started(s))).toEqual(['cashfree_upi', 'cod', 'snapmint', 'cashfree'])
  })

  it('refuses when the keys were removed or blanked, without an error for a gateway that is off', () => {
    for (const providers of [{}, { snapmint: {} }, { snapmint: { keySecret: '' } }]) {
      const r = started(saved({ providers, inactive: { snapmint: ['snapmint'] } }))
      expect(ids(r)).toEqual(['cod'])
      expect(r.errors).toEqual([])
    }
  })

  it('refuses a gateway whose app was uninstalled, even with its keys still saved', () => {
    const s = saved({ providers: { snapmint: { keySecret: 'k' } } })
    expect(ids(started(s, registry()))).toEqual(['cod'])
  })

  it('never uses a waiting Test or Live key set, nor the shop own UPI ID and bank rows', () => {
    const parked = withKeySet({}, 'snapmint', 'live', { keySecret: 'live', mode: 'live' })
    const both = withKeySet(parked.providers, 'snapmint', 'test', { keySecret: 'test' })
    const s = saved({
      providers: { ...both.providers, manual: { upiId: 'a@b', payeeName: 'A' } },
      inactive: { snapmint: ['snapmint'], manual: ['manual'] },
    })
    expect(ids(started(s))).toEqual(['cod', 'snapmint'])
    expect(started(s).providers[1]?.label).toBe('live')
  })
})
