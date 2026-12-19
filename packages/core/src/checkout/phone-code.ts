/** SOURCE OF TRUTH: the checkout phone code — WHAT: whether a store can send checkout codes now (WhatsApp with the code template approved, or SMS), asking for a code on a cart, checking it, and the one address it may fill in: the newest from this store's own orders for that number / WHY: the address and email are personal data, so one place decides who may see them: only the right code, for that exact number, store and cart, and it never signs anyone in */
import { address, cart, customer, customerAddress, order, store } from '@commerce/db'
import { and, desc, eq, inArray, isNull, ne, sql } from 'drizzle-orm'
import { checkCheckoutAddressCode, mintCheckoutAddressCode } from '../accounts/otp'
import { phoneSignInMatch } from '../accounts/phone-proof'
import { normaliseMobile } from '../accounts/schemas'
import type { StoreContext } from '../context'
import { type LoginChannelDeps, loginChannels } from '../customer-accounts/service'
import { phoneBlindIndex } from '../customers/phone-crypto'
import { decryptNotificationSettings, parseNotificationSettings } from '../notifications/settings'

export type CheckoutCodeMethod = 'whatsapp' | 'sms'

export type CheckoutCodeReadiness = {
  /** `no_template`: WhatsApp is connected, but Meta has not approved the sign-in code message. */
  whatsapp: 'ready' | 'no_template' | 'not_connected'
  sms: boolean
}

/** Meta's name for the approved message that carries a code (the sign-in code's template). */
const CODE_TEMPLATE = 'login_code'

/** How long Meta's answer about the template is trusted: long once approved, short until then. */
const APPROVED_MS = 10 * 60 * 1000
const NOT_APPROVED_MS = 60 * 1000

type Asked = { at: number; approved: boolean | null; answer: Promise<boolean> }
const asked = new Map<string, Asked>()

/**
 * Whether Meta has approved the code template, remembered per store so the checkout does not ask
 * on every view. A slow Meta never holds the checkout: after `waitMs` it counts as not approved
 * this time, and the answer is there for the next view.
 */
async function templateApproved(
  key: string,
  ask: () => Promise<boolean>,
  { fresh = false, waitMs }: { fresh?: boolean | undefined; waitMs: number },
): Promise<boolean> {
  const now = Date.now()
  let entry = asked.get(key)
  const keptFor = entry?.approved ? APPROVED_MS : NOT_APPROVED_MS
  if (!entry || fresh || now - entry.at > keptFor) {
    const next: Asked = { at: now, approved: null, answer: Promise.resolve(false) }
    next.answer = ask()
      .catch(() => false)
      .then((approved) => {
        next.approved = approved
        return approved
      })
    asked.set(key, next)
    entry = next
  }
  if (entry.approved !== null) return entry.approved
  let timer: ReturnType<typeof setTimeout> | undefined
  const late = new Promise<boolean>((resolve) => {
    timer = setTimeout(() => resolve(false), waitMs)
  })
  try {
    return await Promise.race([entry.answer, late])
  } finally {
    clearTimeout(timer)
  }
}

/**
 * Can this store really send a checkout code right now? WhatsApp counts only when it is connected,
 * not in test mode, and Meta has approved the code template in the store's template language.
 * `fresh`: ask Meta again (the settings page); else its last answer is used for a while.
 */
export async function checkoutCodeReadiness(
  ctx: StoreContext,
  deps: LoginChannelDeps & { fresh?: boolean | undefined; waitMs?: number | undefined },
): Promise<CheckoutCodeReadiness> {
  const sms = (await loginChannels(ctx, 'sms', deps)).length > 0
  const channels = await loginChannels(ctx, 'whatsapp', deps)
  if (channels.length === 0) return { whatsapp: 'not_connected', sms }
  const [s] = await ctx.tx
    .select({ notifications: store.notifications })
    .from(store)
    .where(eq(store.id, ctx.storeId))
  const { providers } = decryptNotificationSettings(
    parseNotificationSettings(s?.notifications),
    deps.settingsSecret,
  )
  for (const channel of channels) {
    const raw = providers[channel.id] ?? {}
    // Test mode sends plain text, which only reaches people who wrote to the shop today.
    if (raw.useTextMessages === 'true') continue
    const { templateStatuses } = channel
    // A channel without templates to approve sends any text.
    if (!templateStatuses) return { whatsapp: 'ready', sms }
    const language = raw.templateLanguage?.trim() || 'en'
    const approved = await templateApproved(
      `${ctx.storeId}:${channel.id}:${raw.businessAccountId ?? ''}:${language}`,
      async () =>
        (await templateStatuses.call(channel)).some(
          (t) =>
            t.name === CODE_TEMPLATE &&
            t.language === language &&
            t.status.toUpperCase() === 'APPROVED',
        ),
      { fresh: deps.fresh, waitMs: deps.waitMs ?? 1_500 },
    )
    if (approved) return { whatsapp: 'ready', sms }
  }
  return { whatsapp: 'no_template', sms }
}

/** The ways a code can go out, WhatsApp first; empty means the checkout stays as it is. */
export const checkoutCodeMethods = (r: CheckoutCodeReadiness): CheckoutCodeMethod[] => [
  ...(r.whatsapp === 'ready' ? (['whatsapp'] as const) : []),
  ...(r.sms ? (['sms'] as const) : []),
]

export type CheckoutCodeRequest =
  /** `storeName`: who the message says the code is from. */
  | { ok: true; mobile: string; code: string; storeName: string }
  /** `locked`: too many wrong codes for this number this hour. `too_soon`: one was just sent. */
  | { ok: false; reason: 'invalid_phone' | 'too_soon' | 'locked' }

/**
 * Mint a code for a number on a cart; the caller delivers it. Any number this cart had checked
 * before is forgotten. The answer is the same whether or not the shop knows the number: nothing
 * about customers or orders is read here.
 */
export async function requestCheckoutCode(
  ctx: StoreContext,
  input: { cartId: string; phone: unknown; method: CheckoutCodeMethod },
  now: Date = new Date(),
): Promise<CheckoutCodeRequest> {
  const mobile = typeof input.phone === 'string' ? normaliseMobile(input.phone) : null
  if (!mobile) return { ok: false, reason: 'invalid_phone' }
  await forgetCheckoutPhone(ctx, input.cartId)
  const minted = await mintCheckoutAddressCode(
    ctx,
    { mobile, cartId: input.cartId, method: input.method },
    now,
  )
  if (!minted.ok) return { ok: false, reason: minted.locked ? 'locked' : 'too_soon' }
  const [s] = await ctx.tx.select({ name: store.name }).from(store).where(eq(store.id, ctx.storeId))
  return { ok: true, mobile, code: minted.code, storeName: s?.name ?? '' }
}

/** The last address a checked number ordered to here, as the checkout fills it in. */
export type LastCheckoutAddress = {
  name: string
  line1: string
  line2: string
  city: string
  stateCode: string
  pincode: string
  /** The email of the same order; empty when it had none. */
  email: string
}

export type CheckoutCodeCheck =
  /** `saved` is null when this shop has no address for the number: the shopper types one. */
  | { ok: true; mobile: string; saved: LastCheckoutAddress | null }
  | { ok: false; reason: 'invalid' | 'expired' | 'locked' }

/**
 * Check a code. The right one is spent, the cart remembers the number as checked, and the last
 * address for it comes back. It signs nobody in, makes no customer, and proves nothing to
 * phone sign-in (`customer.phone_verified_at` is left alone).
 */
export async function verifyCheckoutCode(
  ctx: StoreContext,
  input: { cartId: string; phone: unknown; code: unknown },
  secret: string,
  now: Date = new Date(),
): Promise<CheckoutCodeCheck> {
  const mobile = typeof input.phone === 'string' ? normaliseMobile(input.phone) : null
  if (!mobile) return { ok: false, reason: 'invalid' }
  const checked = await checkCheckoutAddressCode(
    ctx,
    { mobile, cartId: input.cartId, code: input.code },
    now,
  )
  if (!checked.ok) return checked
  const [row] = await ctx.tx
    .update(cart)
    .set({
      phone: mobile,
      phoneVerifiedIndex: phoneBlindIndex(mobile, secret),
      phoneVerifiedAt: now,
    })
    .where(and(eq(cart.id, input.cartId), eq(cart.storeId, ctx.storeId)))
    .returning({ id: cart.id })
  if (!row) return { ok: false, reason: 'invalid' }
  return { ok: true, mobile, saved: await lastAddressFor(ctx, mobile, secret) }
}

/** How long a reload of the checkout still has the address without a new code. */
const CHECKOUT_PHONE_VERIFIED_MS = 60 * 60 * 1000

/**
 * The number this cart had checked, and its last address, for a reload of the checkout. Null
 * once the hour is over or the cart's number is another one.
 */
export async function verifiedCheckoutPhone(
  ctx: StoreContext,
  cartId: string,
  secret: string,
  now: Date = new Date(),
): Promise<{ mobile: string; saved: LastCheckoutAddress | null } | null> {
  const [c] = await ctx.tx
    .select({ phone: cart.phone, index: cart.phoneVerifiedIndex, at: cart.phoneVerifiedAt })
    .from(cart)
    .where(and(eq(cart.id, cartId), eq(cart.storeId, ctx.storeId)))
  const mobile = c?.phone ? normaliseMobile(c.phone) : null
  if (!c?.index || !c.at || !mobile) return null
  if (now.getTime() - c.at.getTime() > CHECKOUT_PHONE_VERIFIED_MS) return null
  if (c.index !== phoneBlindIndex(mobile, secret)) return null
  return { mobile, saved: await lastAddressFor(ctx, mobile, secret) }
}

/** The shopper changed the number: the cart no longer counts it as checked. */
export async function forgetCheckoutPhone(ctx: StoreContext, cartId: string): Promise<void> {
  await ctx.tx
    .update(cart)
    .set({ phoneVerifiedIndex: null, phoneVerifiedAt: null })
    .where(and(eq(cart.id, cartId), eq(cart.storeId, ctx.storeId)))
}

/**
 * Where this number's newest order in this shop went, in India. Matched on the number typed on
 * the order itself, so the shopper only ever sees what was entered with their own number. With no
 * order, the saved address of a customer whose number was proven (or who has no email): a number
 * typed on somebody else's profile proves nothing (`accounts/phone-proof.ts`). Erased customers
 * never match. Not exported: an address leaves only through a checked number above.
 */
async function lastAddressFor(
  ctx: StoreContext,
  mobile: string,
  secret: string,
): Promise<LastCheckoutAddress | null> {
  // "+91 98765 43210" and "09876543210" on imported orders are the same number; a number
  // abroad that only ends in the same ten digits is not.
  const digits = sql`regexp_replace(${order.phone}, '[^0-9]', '', 'g')`
  const [last] = await ctx.tx
    .select({
      name: address.name,
      line1: address.line1,
      line2: address.line2,
      city: address.city,
      stateCode: address.stateCode,
      pincode: address.pincode,
      email: order.email,
    })
    .from(order)
    .innerJoin(address, eq(address.id, order.shippingAddressId))
    .leftJoin(customer, eq(customer.id, order.customerId))
    .where(
      and(
        eq(order.storeId, ctx.storeId),
        inArray(digits, [mobile, `91${mobile}`, `0${mobile}`]),
        ne(order.status, 'draft'),
        eq(address.country, 'IN'),
        isNull(customer.anonymisedAt),
      ),
    )
    .orderBy(desc(order.placedAt))
    .limit(1)
  if (last) return { ...last, line2: last.line2 ?? '', email: last.email ?? '' }

  const known = phoneSignInMatch(
    await ctx.tx
      .select({ id: customer.id, email: customer.email, phoneVerifiedAt: customer.phoneVerifiedAt })
      .from(customer)
      .where(
        and(
          eq(customer.storeId, ctx.storeId),
          eq(customer.phoneIndex, phoneBlindIndex(mobile, secret)),
          isNull(customer.anonymisedAt),
        ),
      )
      .orderBy(desc(customer.updatedAt))
      .limit(20),
  )
  if (!known) return null
  const [saved] = await ctx.tx
    .select({
      name: customerAddress.name,
      line1: customerAddress.line1,
      line2: customerAddress.line2,
      city: customerAddress.city,
      stateCode: customerAddress.stateCode,
      pincode: customerAddress.pincode,
    })
    .from(customerAddress)
    .where(
      and(
        eq(customerAddress.storeId, ctx.storeId),
        eq(customerAddress.customerId, known.id),
        eq(customerAddress.country, 'IN'),
      ),
    )
    .orderBy(desc(customerAddress.updatedAt))
    .limit(1)
  return saved ? { ...saved, line2: saved.line2 ?? '', email: known.email ?? '' } : null
}
