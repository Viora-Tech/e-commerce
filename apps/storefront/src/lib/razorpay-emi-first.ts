/*
 * Razorpay Checkout opening on card EMI, for a shopper who chose a card EMI plan in the EMI &
 * pay later sheet. Uses Razorpay's documented Checkout options
 * (https://razorpay.com/docs/payments/payment-gateway/web-integration/standard/configure-payment-methods/):
 * a `config.display` block with `{ method: 'emi' }` put first in `sequence`, and
 * `prefill.method: 'emi'`, which opens that method straight away when contact and email are
 * prefilled. The server's options (`payments-razorpay`) stay as they are otherwise: a method
 * the merchant hid, or an order abroad that hides EMI, is never brought back.
 */

type Options = Record<string, unknown>

const isRecord = (v: unknown): v is Options =>
  typeof v === 'object' && v !== null && !Array.isArray(v)

const EMI_BLOCK = 'card_emi'

function hasEmi(block: unknown): boolean {
  return (
    isRecord(block) &&
    Array.isArray(block.instruments) &&
    block.instruments.some((i) => isRecord(i) && i.method === 'emi')
  )
}

/** The display config with card EMI first; null when EMI is hidden or not offered. */
function emiFirstDisplay(display: Options): Options | null {
  const hide = Array.isArray(display.hide) ? display.hide : []
  if (hide.some((h) => isRecord(h) && h.method === 'emi')) return null
  const blocks = isRecord(display.blocks) ? display.blocks : {}
  const sequence = Array.isArray(display.sequence)
    ? display.sequence.filter((x): x is string => typeof x === 'string')
    : []
  const prefs = isRecord(display.preferences) ? display.preferences : {}
  const defaults = prefs.show_default_blocks !== false
  // Only the merchant's own blocks show: lead with the one holding card EMI, if any.
  if (!defaults) {
    const key = Object.keys(blocks).find((k) => hasEmi(blocks[k]))
    if (!key) return null
    const id = `block.${key}`
    return { ...display, sequence: [id, ...sequence.filter((s) => s !== id)] }
  }
  return {
    ...display,
    blocks: { [EMI_BLOCK]: { name: 'Card EMI', instruments: [{ method: 'emi' }] }, ...blocks },
    sequence: [`block.${EMI_BLOCK}`, ...sequence.filter((s) => s !== `block.${EMI_BLOCK}`)],
    preferences: { ...prefs, show_default_blocks: true },
  }
}

/** Razorpay's Checkout options with card EMI first; the same options when EMI is not offered. */
export function emiFirstOptions(options: Options): Options {
  const config = isRecord(options.config) ? options.config : {}
  const display = emiFirstDisplay(isRecord(config.display) ? config.display : {})
  if (!display) return options
  const prefill = isRecord(options.prefill) ? options.prefill : null
  const canOpenOnEmi = !!prefill?.contact && !!prefill?.email
  return {
    ...options,
    config: { ...config, display },
    ...(canOpenOnEmi ? { prefill: { ...prefill, method: 'emi' } } : {}),
  }
}
