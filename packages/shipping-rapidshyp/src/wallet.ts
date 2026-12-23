/**
 * RapidShyp's wallet, as far as its API lets us see it.
 *
 * NO BALANCE API (checked 13 Dec 2026): RapidShyp's API docs (docs.rapidshyp.com, every page in
 * its sitemap: orders, shipments, label, tracking, NDR, returns, pickup locations, wrapper,
 * serviceability) have no wallet or balance endpoint. Its panel shows "Low Balance", but the
 * panel's own calls use a login session, not the API key. So the balance is never read here;
 * a refusal is read for what it says about the wallet instead.
 *
 * Booking #2580 (13 Dec 2026): with ₹7.33 in the wallet, Assign AWB for Amazon Shipping Surface
 * (₹50.41) answered only "AWB allocation failed for all shipments", and staff were told to pick
 * another courier. After a recharge the same booking went through. But #2627 and #2628 (23 Dec
 * 2026) got the same remark for Amazon Shipping Surface with ₹420 in the wallet. So the remark
 * means "no tracking number from this courier": staff are told to use another courier, and the
 * wallet is named only as one possible cause.
 */

/** A remark that names the wallet: "Insufficient wallet balance", "Low balance", "Please recharge". */
const WALLET_REMARK = /(insufficient|low|not\s*enough)\s*(wallet\s*)?balance|recharge|wallet/i

/** "AWB allocation failed for all shipments": no tracking number from the courier (empty wallet in #2580, not in #2627). */
const ALLOCATION_FAILED = /awb\s*allocation\s*failed/i

/** ₹50.41, ₹500 (no ".00"). */
export const rupees = (paise: number) => {
  const r = paise / 100
  return `₹${Number.isInteger(r) ? r : r.toFixed(2)}`
}

/** The balance a remark quotes ("Wallet balance is Rs. 7.33"), in paise, if it quotes one. */
export function walletBalanceIn(remark: string | null | undefined): number | undefined {
  const m = /balance[^\d₹-]{0,30}(?:₹|rs\.?|inr)?\s*(-?\d+(?:\.\d+)?)/i.exec(remark ?? '')
  if (!m?.[1]) return undefined
  const value = Number(m[1])
  return Number.isFinite(value) ? Math.round(value * 100) : undefined
}

/** Remarks worth a price lookup when no price came with the booking. */
export const mentionsWallet = (remark: string | null | undefined) =>
  WALLET_REMARK.test(remark ?? '') || ALLOCATION_FAILED.test(remark ?? '')

/**
 * What to tell staff about the wallet for a refusal remark, or null when the remark has nothing
 * to do with it. `needPaise` is the picked courier's price, when known.
 */
export function walletAdvice(
  remark: string | null | undefined,
  needPaise: number | undefined,
): string | null {
  const text = remark?.trim() ?? ''
  const need = needPaise != null && needPaise > 0 ? rupees(needPaise) : null
  if (WALLET_REMARK.test(text)) {
    const has = walletBalanceIn(text)
    if (has != null && need) {
      return `RapidShyp wallet has ${rupees(has)}, this shipment needs about ${need}. Recharge the wallet in RapidShyp, then book again.`
    }
    if (need) {
      return `RapidShyp wallet is too low: this shipment needs about ${need}. Recharge the wallet in RapidShyp, then book again.`
    }
    return 'RapidShyp wallet is too low for this shipment. Recharge the wallet in RapidShyp, then book again.'
  }
  if (ALLOCATION_FAILED.test(text)) {
    return `RapidShyp could not get a tracking number from this courier. Book it with another courier, or ask RapidShyp why. A wallet below${need ? ` about ${need}` : ' the shipment price'} can also cause this.`
  }
  return null
}
