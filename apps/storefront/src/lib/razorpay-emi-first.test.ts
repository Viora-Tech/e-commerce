import { describe, expect, it } from 'vitest'
import { emiFirstOptions } from './razorpay-emi-first'

// The shapes `payments-razorpay` (razorpay.ts) sends as Checkout `config`.
const block = (method: string) => ({ name: method, instruments: [{ method }] })
const buildDisplayConfig = (emi: boolean) =>
  emi
    ? {
        display: {
          blocks: {
            emi: {
              name: 'Pay in EMIs',
              instruments: [{ method: 'cardless_emi', providers: ['snapmint'] }, { method: 'emi' }],
            },
          },
          sequence: ['block.emi'],
          preferences: { show_default_blocks: true },
        },
      }
    : { display: { preferences: { show_default_blocks: true } } }
const buildMethodDisplayConfig = (methods: string[]) => ({
  display: {
    blocks: Object.fromEntries(methods.map((m) => [m, block(m)])),
    sequence: methods.map((m) => `block.${m}`),
    preferences: { show_default_blocks: false },
  },
})
const buildAbroadDisplayConfig = () => ({
  display: {
    hide: [
      { method: 'upi' },
      { method: 'netbanking' },
      { method: 'emi' },
      { method: 'cardless_emi' },
    ],
    preferences: { show_default_blocks: true },
  },
})

const base = { key: 'rzp_test_abc123', amount: 400_000, order_id: 'order_1' }
const prefill = { name: 'Asha', email: 'a@example.com', contact: '9999999999' }

describe('Razorpay Checkout opening on card EMI', () => {
  it('puts a card EMI block first over Razorpay default blocks and opens on EMI', () => {
    const out = emiFirstOptions({ ...base, prefill, config: buildDisplayConfig(true) })
    const display = (out.config as { display: Record<string, unknown> }).display
    expect(display.sequence).toEqual(['block.card_emi', 'block.emi'])
    expect(display.blocks).toMatchObject({ card_emi: { instruments: [{ method: 'emi' }] } })
    expect(display.preferences).toEqual({ show_default_blocks: true })
    expect(out.prefill).toEqual({ ...prefill, method: 'emi' })
    expect(out.order_id).toBe('order_1')
  })

  it('does not open on EMI without contact and email to prefill', () => {
    const out = emiFirstOptions({ ...base, config: buildDisplayConfig(false) })
    expect(out.prefill).toBeUndefined()
    expect((out.config as { display: { sequence: string[] } }).display.sequence).toEqual([
      'block.card_emi',
    ])
  })

  it('leads with the merchant’s own EMI block when only their methods show', () => {
    const out = emiFirstOptions({
      ...base,
      prefill,
      config: buildMethodDisplayConfig(['upi', 'card', 'emi']),
    })
    const display = (out.config as { display: Record<string, unknown> }).display
    expect(display.sequence).toEqual(['block.emi', 'block.upi', 'block.card'])
    expect(Object.keys(display.blocks as object)).toEqual(['upi', 'card', 'emi'])
  })

  it('changes nothing when EMI is not offered or hidden', () => {
    const noEmi = { ...base, prefill, config: buildMethodDisplayConfig(['upi', 'card']) }
    expect(emiFirstOptions(noEmi)).toEqual(noEmi)
    const abroad = { ...base, prefill, config: buildAbroadDisplayConfig() }
    expect(emiFirstOptions(abroad)).toEqual(abroad)
  })
})
