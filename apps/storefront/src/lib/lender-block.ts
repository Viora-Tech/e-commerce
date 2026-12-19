import type { CheckoutMethod, LenderBlock } from './payments'

/** Snapmint's smallest and largest order (their mail, 23 Nov 2026). */
const SNAPMINT_MIN_PAISE = 199_00
const SNAPMINT_MAX_PAISE = 1_00_000_00

/** What stops the lender taking this order: its amount, then Snapmint's own "no"; else null. */
export function lenderBlockFor(
  orderValuePaise: number,
  /** Snapmint's answer; undefined while it is asked or when it gave none (the option stays open). */
  visible: boolean | undefined,
): LenderBlock | null {
  if (orderValuePaise < SNAPMINT_MIN_PAISE || orderValuePaise > SNAPMINT_MAX_PAISE) return 'amount'
  return visible === false ? 'shopper' : null
}

/** The ways to pay with the lender marked as blocked, still in their place. */
export const withLenderBlock = (
  methods: CheckoutMethod[],
  lenderId: string,
  block: LenderBlock | null,
): CheckoutMethod[] =>
  block ? methods.map((m) => (m.id === lenderId ? { ...m, blocked: block } : m)) : methods
