'use server'

import 'server-only'

import { loadEnv, settingsSecret } from '@commerce/config'
import {
  addToCart,
  CommerceError,
  createAddress,
  createCart,
  deleteAddress,
  deliverLoginCode,
  getCart,
  getCustomerOrder,
  linkIdentity,
  openToken,
  otpLimiterId,
  reorderLines,
  requestLoginCode,
  revokeCustomerSession,
  setCustomerBirthday,
  setDefaultAddress,
  updateAddress,
  updateProfile,
  verifyLoginCode,
} from '@commerce/core'
import { registriesForStore } from '@commerce/core/registries'
import { revalidatePath } from 'next/cache'
import { headers } from 'next/headers'
import { redirect } from 'next/navigation'
import { accountContent } from '@/data/account'
import { linkAffiliateByProvenEmail } from './affiliate-link'
import { readCartId, writeCartId } from './cart-cookie'
import {
  clearCustomerToken,
  currentCustomer,
  readCustomerToken,
  safeReturnTo,
  writeCustomerToken,
} from './customer-session'
import { devOtpEnabled, rememberDevOtp } from './dev-otp'
import type { PendingLink } from './login-errors'
import { requestMarketId } from './market-catalog'
import { clientIp, rateLimited } from './rate-limit'
import { lifetimeFor, PENDING_LINK_COOKIE, takeCookie } from './shopper-login'
import { inStore } from './store-context'

/**
 * Account server actions. The store is the one the proxy resolved from the
 * hostname (`x-store-id`), never an argument the browser could change, and the
 * customer is always the session's, never an id from the form.
 */
async function storeId(): Promise<string> {
  const id = (await headers()).get('x-store-id')
  if (!id) throw new Error('store not resolved')
  return id
}

async function me(sid: string) {
  const c = await currentCustomer(sid)
  if (!c) redirect('/account/login')
  return c
}

type CodeRequestState = { ok: boolean; email?: string; error?: string }

/** Existing per-email resend lockout (`requestLoginCode`'s `too_soon`) stays; this is a coarser backstop against bursts. */
const OTP_SEND_EMAIL_RULE = { limit: 5, windowMs: 10 * 60 * 1000 }
const OTP_SEND_IP_RULE = { limit: 20, windowMs: 10 * 60 * 1000 }
const OTP_VERIFY_EMAIL_RULE = { limit: 10, windowMs: 10 * 60 * 1000 }
const OTP_VERIFY_IP_RULE = { limit: 40, windowMs: 10 * 60 * 1000 }

export async function requestCodeAction(email: string): Promise<CodeRequestState> {
  const sid = await storeId()
  const copy = accountContent.login.errors
  const ip = clientIp(await headers())
  const [byEmail, byIp] = await Promise.all([
    rateLimited('login-code-send:email', otpLimiterId(sid, 'email', email), OTP_SEND_EMAIL_RULE),
    rateLimited('login-code-send:ip', ip, OTP_SEND_IP_RULE),
  ])
  if (!byEmail.ok || !byIp.ok) return { ok: false, error: copy.rateLimited }
  const result = await inStore(sid, (tx) => requestLoginCode({ storeId: sid, tx }, email))
  if (!result.ok) {
    return { ok: false, error: result.reason === 'too_soon' ? copy.tooSoon : copy.invalidEmail }
  }
  const env = loadEnv(process.env)
  const sent = await inStore(sid, async (tx) =>
    deliverLoginCode(
      { storeId: sid, tx },
      { email: result.email, code: result.code },
      {
        registry: (await registriesForStore(tx, sid)).notifications,
        settingsSecret: env.SETTINGS_SECRET,
      },
    ),
  )
  if (devOtpEnabled() || process.env.NODE_ENV !== 'production') {
    console.log(`[account] sign-in code for ${result.email}: ${result.code}`)
    rememberDevOtp(sid, result.email, result.code)
  } else if (sent === 0) {
    return { ok: false, error: copy.noEmail }
  }
  return { ok: true, email: result.email }
}

export async function verifyCodeAction(
  email: string,
  code: string,
  returnTo: string,
  remember = true,
): Promise<{ error: string } | undefined> {
  const sid = await storeId()
  const ip = clientIp(await headers())
  const [byEmail, byIp] = await Promise.all([
    rateLimited(
      'login-code-verify:email',
      otpLimiterId(sid, 'email', email),
      OTP_VERIFY_EMAIL_RULE,
    ),
    rateLimited('login-code-verify:ip', ip, OTP_VERIFY_IP_RULE),
  ])
  if (!byEmail.ok || !byIp.ok) return { error: accountContent.login.errors.rateLimited }
  const life = await lifetimeFor(sid, remember)
  const result = await inStore(sid, (tx) =>
    verifyLoginCode({ storeId: sid, tx }, email, code, new Date(), life.ttlMs),
  )
  if (!result.ok) return { error: accountContent.login.errors[result.reason] }
  await linkPendingIdentity(sid, result.customerId, email)
  await linkAffiliateByProvenEmail(sid, result.customerId, email)
  await writeCustomerToken(result.token, result.expiresAt, life.persistent)
  revalidatePath('/', 'layout')
  redirect(safeReturnTo(returnTo))
}

/**
 * A Facebook (or other) sign-in whose email the provider did not verify waits in a
 * signed cookie; the code just proved this email, so the identity joins this customer.
 */
async function linkPendingIdentity(sid: string, customerId: string, email: string) {
  const opened = openToken<PendingLink>(
    await takeCookie(PENDING_LINK_COOKIE),
    settingsSecret(),
    'pending-link',
  )
  if (!opened.ok || opened.payload.m !== email.trim().toLowerCase()) return
  const p = opened.payload
  await inStore(sid, (tx) =>
    linkIdentity({ storeId: sid, tx }, customerId, {
      provider: p.p,
      subject: p.s,
      email: p.m,
      emailVerified: true,
      name: p.n || null,
    }),
  )
}

export async function signOutAction(): Promise<void> {
  const sid = await storeId()
  const token = await readCustomerToken()
  if (token) await inStore(sid, (tx) => revokeCustomerSession({ storeId: sid, tx }, token))
  await clearCustomerToken()
  revalidatePath('/', 'layout')
  redirect('/')
}

/** The Year recap's "Use another account": sign out, then sign in again and come back to `/recap`. */
export async function recapOtherAccountAction(): Promise<void> {
  const sid = await storeId()
  const token = await readCustomerToken()
  if (token) await inStore(sid, (tx) => revokeCustomerSession({ storeId: sid, tx }, token))
  await clearCustomerToken()
  redirect('/account/login?return_to=%2Frecap')
}

type FormResult = { ok: true } | { ok: false; errors: Record<string, string> }

export async function saveAddressAction(
  addressId: string | null,
  input: Record<string, unknown>,
): Promise<FormResult> {
  const sid = await storeId()
  const c = await me(sid)
  const r = await inStore(sid, (tx) =>
    addressId
      ? updateAddress({ storeId: sid, tx }, c.id, addressId, input)
      : createAddress({ storeId: sid, tx }, c.id, input),
  )
  if (!r.ok) return r
  revalidatePath('/account/addresses')
  return { ok: true }
}

export async function deleteAddressAction(addressId: string): Promise<void> {
  const sid = await storeId()
  const c = await me(sid)
  await inStore(sid, (tx) => deleteAddress({ storeId: sid, tx }, c.id, addressId))
  revalidatePath('/account/addresses')
}

export async function defaultAddressAction(addressId: string): Promise<void> {
  const sid = await storeId()
  const c = await me(sid)
  await inStore(sid, (tx) => setDefaultAddress({ storeId: sid, tx }, c.id, addressId))
  revalidatePath('/account/addresses')
}

export async function saveProfileAction(input: Record<string, unknown>): Promise<FormResult> {
  const sid = await storeId()
  const c = await me(sid)
  const r = await inStore(sid, (tx) =>
    updateProfile({ storeId: sid, tx }, c.id, input, settingsSecret()),
  )
  if (!r.ok) return r
  revalidatePath('/account', 'layout')
  return { ok: true }
}

/**
 * Loyalty points: the shopper adds their birthday once (`YYYY-MM-DD` from the date field; only
 * the month and day are kept), so it cannot be moved to collect birthday points again.
 */
export async function saveBirthdayAction(
  birthday: string,
): Promise<{ ok: true; birthday: string | null } | { ok: false; reason: string }> {
  const sid = await storeId()
  const c = await me(sid)
  const r = await inStore(sid, (tx) =>
    setCustomerBirthday({ storeId: sid, tx }, c.id, birthday, 'shopper'),
  )
  if (!r.ok) return { ok: false, reason: r.reason }
  revalidatePath('/account/points')
  return { ok: true, birthday: r.birthday }
}

/** How many left-out items the cart names before "and N more". */
const REORDER_SKIPPED_SHOWN = 5

/** "Buy again": put the order's still-available lines in the cart and open it. */
export async function reorderAction(number: number): Promise<void> {
  const sid = await storeId()
  const c = await me(sid)
  const existing = await readCartId()
  const result = await inStore(sid, async (tx) => {
    const ctx = { storeId: sid, tx }
    const lines = await reorderLines(ctx, c.id, number)
    if (lines.length === 0) return null
    const order = await getCustomerOrder(ctx, c.id, number)
    const current = existing ? await getCart(ctx, existing) : null
    const id = current?.status === 'open' ? (existing as string) : await createCart(ctx)
    // A line the store refuses today (out of stock, not sold in this market, hidden, over its
    // limit) stays out; the rest still go in, as Shopify's "Buy again" does.
    const marketId = await requestMarketId()
    const added = new Set<string>()
    for (const l of lines) {
      const ok = await addToCart(ctx, id, l.variantId, l.quantity, { marketId }).then(
        () => true,
        (err: unknown) => {
          if (err instanceof CommerceError) return false
          throw err
        },
      )
      if (ok) added.add(l.variantId)
    }
    if (added.size === 0) return null
    // The cart names what was left out, rather than leaving the shopper to spot it (#162).
    const skipped = (order?.lines ?? [])
      .filter((l) => !added.has(l.variantId))
      .map((l) => (l.variantTitle ? `${l.title} (${l.variantTitle})` : l.title))
    return { id, skipped }
  })
  const cartId = result?.id ?? null
  if (cartId && cartId !== existing) await writeCartId(cartId)
  revalidatePath('/', 'layout')
  if (!result) redirect(`/account/orders/${number}?reorder=none`)
  const query = new URLSearchParams()
  for (const title of result.skipped.slice(0, REORDER_SKIPPED_SHOWN)) query.append('skipped', title)
  if (result.skipped.length > REORDER_SKIPPED_SHOWN) {
    query.set('skipped_more', String(result.skipped.length - REORDER_SKIPPED_SHOWN))
  }
  redirect(query.size > 0 ? `/cart?${query}` : '/cart')
}
