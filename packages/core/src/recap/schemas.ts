/** SOURCE OF TRUTH: Year recap app settings — WHAT: the app id and the merchant's settings (page on, year, link end, thank-you codes, who gets it, channels, send date, which slides show) with their defaults / WHY: the admin, the API, the storefront page and the sender read one shape; client-safe (no database) */
import { z } from 'zod'

export const YEAR_RECAP_APP_ID = 'year-recap'

/** What one thank-you code takes off. `none` sends the recap without a code. */
const RECAP_GIFT_KINDS = ['percent', 'fixed', 'none'] as const
export type RecapGiftKind = (typeof RECAP_GIFT_KINDS)[number]

/** Who the merchant sends the link to. */
const RECAP_AUDIENCES = ['all', 'repeat', 'first'] as const
export type RecapAudience = (typeof RECAP_AUDIENCES)[number]

const RecapGiftSchema = z.object({
  kind: z.enum(RECAP_GIFT_KINDS),
  /** Whole percent off the order, for `percent`. */
  percent: z.number().int().min(1).max(90),
  /** Rupees off in paise, for `fixed`. */
  amountPaise: z.number().int().min(100).max(10_000_000),
  /** The code works on orders from this subtotal (paise); 0 for any order. */
  minSubtotalPaise: z.number().int().min(0).max(100_000_000),
})
export type RecapGift = z.infer<typeof RecapGiftSchema>

const DATE = z.iso.date()

/**
 * Written field by field with defaults (not `.partial()`), so an older stored value gains the new
 * fields' defaults. Off by default: nothing opens and nothing is sent until the merchant turns it
 * on, saves and presses Send.
 */
export const YearRecapSettingsSchema = z.object({
  /** The private recap page opens for customers with a link. */
  enabled: z.boolean().default(false),
  /** The calendar year the recap covers (store time zone). */
  year: z.number().int().min(2020).max(2100).default(2026),
  /** Links stop working at the end of this day (store time zone). */
  linkEndsOn: DATE.default('2027-01-31'),
  /** The code for customers with 2+ orders in the year (and for everyone without `oneOrderGiftOn`). */
  gift: RecapGiftSchema.default({
    kind: 'percent',
    percent: 10,
    amountPaise: 30_000,
    minSubtotalPaise: 0,
  }),
  /** One-order customers get `oneOrderGift` instead of `gift`. */
  oneOrderGiftOn: z.boolean().default(true),
  oneOrderGift: RecapGiftSchema.default({
    kind: 'fixed',
    percent: 10,
    amountPaise: 30_000,
    minSubtotalPaise: 200_000,
  }),
  /** Codes stop working at the end of this day (store time zone). */
  codeEndsOn: DATE.default('2027-01-31'),
  /** Letters the codes start with ("THANKS" makes THANKS-7K2QX9FD). */
  codePrefix: z
    .string()
    .trim()
    .max(12)
    .regex(/^[A-Za-z]*$/)
    .default('THANKS'),
  audience: z.enum(RECAP_AUDIENCES).default('all'),
  /** Send by email (customers who said yes to email offers). */
  email: z.boolean().default(true),
  /** Send by WhatsApp (customers who said yes to WhatsApp), with an approved template. */
  whatsapp: z.boolean().default(false),
  /** The Meta-approved WhatsApp template's name and language. */
  whatsappTemplate: z
    .string()
    .trim()
    .max(100)
    .regex(/^[a-z0-9_]*$/)
    .default('year_recap'),
  whatsappLanguage: z.string().trim().max(10).default('en'),
  /** The day the messages go out; null until the merchant picks one (Send stays off). */
  sendOn: DATE.nullable().default(null),
  /** The "Top 5%" slide for customers in the top quarter. */
  showRank: z.boolean().default(true),
  /** The "You saved" slide (discount codes used); never on share cards. */
  showSaved: z.boolean().default(true),
  /** The share card's "Show my first name" switch starts on. */
  shareFirstName: z.boolean().default(true),
})
export type YearRecapSettings = z.infer<typeof YearRecapSettingsSchema>

/** The store's settings, defaults filled; a bad stored value reads as the defaults. */
export function parseYearRecapSettings(raw: unknown): YearRecapSettings {
  const r = YearRecapSettingsSchema.safeParse(raw ?? {})
  return r.success ? r.data : YearRecapSettingsSchema.parse({})
}

/** The gift a customer with this many orders in the year gets (`none` = no code). */
export function giftFor(settings: YearRecapSettings, orders: number): RecapGift {
  return orders === 1 && settings.oneOrderGiftOn ? settings.oneOrderGift : settings.gift
}
