import { encryptProviderSettings, type ProviderSettings } from '@commerce/core'
import type { ProviderField } from '@commerce/payments'
import { describe, expect, it } from 'vitest'
import { prepareProviderSettings, presentProviderSettings } from '../src/services/provider-settings'

/**
 * #1915: a settings read must never send a saved secret in clear, whether the app that owns it
 * is installed (its fields say which value is secret) or uninstalled (its fields are gone).
 */
const secret = 'test-secret-test-secret-test-secret-1234'
const MERCHANT_KEY = 'mk_live_9f8e7d6c5b4a3210'
const API_KEY = 'ak_neutral_name_7777'

const snapmintFields: ProviderField[] = [
  { key: 'merchantId', label: 'Merchant ID' },
  { key: 'merchantKey', label: 'Merchant key', secret: true },
] as ProviderField[]

const factory = (fields: ProviderField[]) => ({
  label: 'Snapmint',
  fields,
  validateConfig: () => ({ ok: true as const }),
})

/** The store registry with Snapmint installed, and the same store after uninstalling it. */
const installed = {
  ids: () => ['cod', 'snapmint'],
  get: (id: string) =>
    id === 'snapmint' ? factory(snapmintFields) : id === 'cod' ? factory([]) : undefined,
}
const uninstalled = {
  ids: () => ['cod'],
  get: (id: string) => (id === 'cod' ? factory([]) : undefined),
}

/** What the settings row holds: Snapmint's key encrypted (saved while installed). */
function stored(): ProviderSettings {
  return encryptProviderSettings(
    {
      enabled: ['cod'],
      providers: {
        cod: { note: 'Pay on delivery' },
        snapmint: { merchantId: 'M-1001', merchantKey: MERCHANT_KEY },
        // An app whose definition this deployment no longer has at all.
        'gone-app': { apiKey: API_KEY, region: 'ap-south-1' },
      },
    },
    secret,
    (id) => installed.get(id)?.fields,
  )
}

const leaks = (out: unknown) => {
  const json = JSON.stringify(out)
  return [MERCHANT_KEY, API_KEY].filter((v) => json.includes(v))
}

describe('presentProviderSettings masking (#1915)', () => {
  it('masks a declared secret field of an installed app', () => {
    const out = presentProviderSettings(stored(), secret, installed)
    expect(leaks(out)).toEqual([])
    expect(out.providers.snapmint?.merchantKey).toBe(`••••${MERCHANT_KEY.slice(-4)}`)
    // A field the app does not mark secret still shows (the Connect form needs it).
    expect(out.providers.snapmint?.merchantId).toBe('M-1001')
    expect(out.providers.cod?.note).toBe('Pay on delivery')
  })

  it('masks every value of an uninstalled app, even a secret with a neutral name', () => {
    const out = presentProviderSettings(stored(), secret, uninstalled)
    expect(leaks(out)).toEqual([])
    expect(out.providers.snapmint?.merchantKey).toBe(`••••${MERCHANT_KEY.slice(-4)}`)
    expect(out.providers.snapmint?.merchantId).toMatch(/^••••/)
    expect(out.providers['gone-app']?.apiKey).toMatch(/^••••/)
    expect(out.providers['gone-app']?.region).toMatch(/^••••/)
    // Installed providers are untouched.
    expect(out.providers.cod?.note).toBe('Pay on delivery')
  })

  it('a save of the masked form keeps the uninstalled app’s stored values as they were', () => {
    const current = stored()
    const masked = presentProviderSettings(current, secret, uninstalled)
    const next = prepareProviderSettings(masked, current, uninstalled, secret, 'payment provider')
    const back = presentProviderSettings(next, secret, installed)
    expect(back.providers.snapmint?.merchantId).toBe('M-1001')
    expect(back.providers.snapmint?.merchantKey).toBe(`••••${MERCHANT_KEY.slice(-4)}`)
    // Still encrypted at rest, never written back in clear.
    expect(JSON.stringify(next)).not.toContain(MERCHANT_KEY)
  })
})
