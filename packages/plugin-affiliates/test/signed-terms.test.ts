/** Signed program terms: checked like a contract signature, frozen text, admin view. No database. */
import { describe, expect, it } from 'vitest'
import { AffiliateError } from '../src/store-settings'
import { signedTermsView, signTerms, termsSha256 } from '../src/signed-terms'

const TERMS = '1. Sharing\nShare your link honestly.\n\n2. Payment\nPaid monthly by UPI.'
/** A long enough stroke to count as a signature, not a tap. */
const DRAWN: [number, number][][] = [
  [
    [10, 100],
    [200, 120],
    [400, 90],
  ],
]
const FROM = { ip: '203.0.113.7', userAgent: 'Mozilla/5.0 test' }
const NOW = new Date('2026-12-30T10:00:00.000Z')

const input = (over: Record<string, unknown> = {}) =>
  ({
    name: 'Asha Rao',
    signature: DRAWN,
    agreed: true,
    shown: termsSha256(TERMS),
    ...over,
  }) as Parameters<typeof signTerms>[1]

const code = (fn: () => unknown): string | null => {
  try {
    fn()
    return null
  } catch (err) {
    return err instanceof AffiliateError ? err.code : 'other'
  }
}

describe('signTerms', () => {
  it('keeps the text as shown, the name, signature, time, address and device', () => {
    const s = signTerms(TERMS, input(), FROM, NOW)
    expect(s).toEqual({
      v: 1,
      text: TERMS,
      sha256: termsSha256(TERMS),
      name: 'Asha Rao',
      signature: DRAWN,
      at: '2026-12-30T10:00:00.000Z',
      ip: '203.0.113.7',
      device: 'Mozilla/5.0 test',
    })
  })

  it('refuses terms edited after the page was opened', () => {
    expect(code(() => signTerms(`${TERMS}\n3. New rule`, input(), FROM, NOW))).toBe(
      'TERMS_CHANGED',
    )
  })

  it('refuses a missing name, a tap instead of a signature, or no tick', () => {
    expect(code(() => signTerms(TERMS, input({ name: 'A' }), FROM, NOW))).toBe('TERMS_NOT_SIGNED')
    const tap = [[[10, 10]]]
    expect(code(() => signTerms(TERMS, input({ signature: tap }), FROM, NOW))).toBe(
      'TERMS_NOT_SIGNED',
    )
    expect(code(() => signTerms(TERMS, input({ agreed: false }), FROM, NOW))).toBe(
      'TERMS_NOT_SIGNED',
    )
    const outside = [
      [
        [0, 0],
        [9999, 0],
      ],
    ]
    expect(code(() => signTerms(TERMS, input({ signature: outside }), FROM, NOW))).toBe(
      'TERMS_NOT_SIGNED',
    )
  })

  it('cuts a long address and device like contracts do', () => {
    const s = signTerms(TERMS, input(), { ip: 'x'.repeat(100), userAgent: 'y'.repeat(900) }, NOW)
    expect(s.ip).toHaveLength(64)
    expect(s.device).toHaveLength(400)
  })
})

describe('signedTermsView', () => {
  it('shows name, time, signature and text, never the address or device', () => {
    const view = signedTermsView(signTerms(TERMS, input(), FROM, NOW))
    expect(view).toEqual({
      name: 'Asha Rao',
      at: '2026-12-30T10:00:00.000Z',
      signature: DRAWN,
      text: TERMS,
    })
    expect(Object.keys(view ?? {})).toEqual(['name', 'at', 'signature', 'text'])
  })

  it('reads an erased copy (no address or device) and nothing for none or junk', () => {
    const { ip: _ip, device: _device, ...erased } = signTerms(TERMS, input(), FROM, NOW)
    expect(signedTermsView(erased)?.name).toBe('Asha Rao')
    expect(signedTermsView(null)).toBeNull()
    expect(signedTermsView({ v: 1, text: 'x' })).toBeNull()
  })
})
