/** SOURCE OF TRUTH: manual payment method rows — WHAT the "UPI ID" and "Bank transfer" rows under Manual payment methods switch and say / WHY both rows share the one `manual` provider, so orders, reminders and expiry keep working unchanged (audit #149) */
import { z } from 'zod'

/*
 * Pure (no database), so the admin can import it through `@commerce/core/manual-rows`
 * without pulling the server barrel.
 *
 * Both rows are the built-in `manual` provider: the shopper pays the store
 * directly and the order waits as pending payment until a staff member marks
 * it paid. Each row has its own on/off and its own instructions for the
 * shopper. Stores saved before the rows existed have both rows on, so they
 * behave exactly as before.
 */

export const MANUAL_ROW_IDS = ['upi', 'bank'] as const
export type ManualRowId = (typeof MANUAL_ROW_IDS)[number]

export const ManualRowSchema = z.object({
  on: z.boolean(),
  /** Shown to the shopper with the payment details (checkout, thank-you page, email). */
  note: z.string().max(500).optional(),
})
export type ManualRow = z.infer<typeof ManualRowSchema>

export const ManualRowsSchema = z.object({
  upi: ManualRowSchema.optional(),
  bank: ManualRowSchema.optional(),
})
export type ManualRows = z.infer<typeof ManualRowsSchema>

/*
 * Bank transfer abroad (Markets): the store's own accounts in other currencies (a bank abroad, or
 * Razorpay's global accounts in USD, GBP, EUR…), one per currency, typed by the merchant. A
 * shopper on a market in that currency is offered "Bank transfer" with that account; the order
 * waits as pending payment like the UPI ID and bank rows, on the same `manual` provider.
 */

const text = (max: number) => z.string().trim().max(max)

export const IntlBankAccountSchema = z.object({
  /** ISO 4217, upper case: the market currency this account takes. */
  currency: z
    .string()
    .trim()
    .toUpperCase()
    .regex(/^[A-Z]{3}$/),
  bankName: text(120).min(1),
  accountHolder: text(120).min(1),
  /** Account number or IBAN. */
  accountNumber: text(64).min(1),
  /** ABA routing number, sort code, BSB, transit number: whatever the account's country uses. */
  routingCode: text(64).optional(),
  swift: text(16).optional(),
  /** What the shopper reads with the details: the reference to quote, fees, how long it takes. */
  instructions: text(500).optional(),
})
export type IntlBankAccount = z.infer<typeof IntlBankAccountSchema>

export const IntlBankSchema = z.object({
  on: z.boolean(),
  accounts: z
    .array(IntlBankAccountSchema)
    .max(12)
    .refine((a) => new Set(a.map((x) => x.currency)).size === a.length, {
      message: 'one account per currency',
    }),
})
export type IntlBank = z.infer<typeof IntlBankSchema>

/** The account a shopper paying in `currency` is shown; null when the method is off or has none. */
export function intlBankAccountFor(
  intl: IntlBank | undefined,
  currency: string | null | undefined,
): IntlBankAccount | null {
  if (!intl?.on || !currency) return null
  const c = currency.toUpperCase()
  if (c === 'INR') return null
  return intl.accounts.find((a) => a.currency === c) ?? null
}

/** True when bank transfer abroad is on with at least one account. */
export const intlBankLive = (intl: IntlBank | undefined): boolean =>
  Boolean(intl?.on && intl.accounts.length > 0)

/** The `manual` provider config key that carries the accounts abroad to checkout (JSON). */
export const INTL_ACCOUNTS_KEY = 'intlAccounts'

type ManualConfig = Record<string, string | undefined>

/** The details a row needs before it can be switched on. */
export function manualRowReady(id: ManualRowId, cfg: ManualConfig | undefined): boolean {
  const has = (k: string) => Boolean(cfg?.[k]?.trim())
  return id === 'upi'
    ? has('upiId') && has('payeeName')
    : has('bankName') && has('accountName') && has('accountNumber') && has('ifsc')
}

/** A row's switch; a row never saved is on (the store's state before the rows existed). */
export const manualRowOn = (rows: ManualRows | undefined, id: ManualRowId): boolean =>
  rows?.[id]?.on ?? true

const UPI_KEYS = ['upiId', 'payeeName'] as const
const BANK_KEYS = ['bankName', 'accountName', 'accountNumber', 'ifsc'] as const

/**
 * The `manual` provider's config as checkout uses it: a row that is off has
 * its details left out (so the shopper never sees them), and each row's own
 * instructions are added to the shared note.
 */
export function manualConfigForCheckout(
  cfg: Record<string, string>,
  rows: ManualRows | undefined,
  intl?: IntlBank | undefined,
): Record<string, string> {
  const out = { ...cfg }
  delete out[INTL_ACCOUNTS_KEY]
  if (intlBankLive(intl)) out[INTL_ACCOUNTS_KEY] = JSON.stringify(intl?.accounts)
  const notes: string[] = []
  if (cfg.note?.trim()) notes.push(cfg.note.trim())
  for (const id of MANUAL_ROW_IDS) {
    if (!manualRowOn(rows, id)) {
      for (const k of id === 'upi' ? UPI_KEYS : BANK_KEYS) delete out[k]
      continue
    }
    const note = rows?.[id]?.note?.trim()
    if (note && manualRowReady(id, cfg)) notes.push(note)
  }
  if (notes.length) out.note = notes.join('\n')
  else delete out.note
  return out
}

/** True when at least one row is on and has its details: the `manual` provider belongs at checkout. */
export function anyManualRowLive(
  cfg: ManualConfig | undefined,
  rows: ManualRows | undefined,
  /** Bank transfer abroad keeps the `manual` provider at checkout too. */
  intl?: IntlBank | undefined,
) {
  return (
    intlBankLive(intl) ||
    MANUAL_ROW_IDS.some((id) => manualRowOn(rows, id) && manualRowReady(id, cfg))
  )
}
