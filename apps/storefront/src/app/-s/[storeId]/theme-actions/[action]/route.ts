import type { NewsletterState } from '@commerce/blocks/puck'
import { resolveThemeVariantId, revokeCustomerSession } from '@commerce/core'
import { revalidatePath } from 'next/cache'
import {
  ACCOUNT_FORM_ACTIONS,
  ACCOUNT_JSON_ACTIONS,
  accountFormAction,
  accountJsonAction,
} from '@/lib/account-form-actions'
import { leaveReviewAction } from '@/lib/account-review-actions'
import {
  startClaimVideoAction,
  submitExchangeAction,
  submitWarrantyAction,
} from '@/lib/aftercare-actions'
import { payBalanceAction } from '@/lib/balance-actions'
import { openBuyNow } from '@/lib/buy-now'
import { addLineAction, cartCountAction, setQuantityAction } from '@/lib/cart-actions'
import { requestCartWords } from '@/lib/cart-refusal'
import { cartUpsellDrawerAction } from '@/lib/cart-upsell-actions'
import { submitContact } from '@/lib/contact-actions'
import { clearCustomerToken, currentCustomer, readCustomerToken } from '@/lib/customer-session'
import { applyDiscountAction, removeDiscountAction } from '@/lib/discount-actions'
import { islandAction } from '@/lib/hono-island/actions'
import { editorSectionsResponse } from '@/lib/liquid-editor-sections'
import { CART_REFUSED_COOKIE } from '@/lib/liquid-shim'
import { renderStaticLiquidSection } from '@/lib/liquid-static-section'
import { requestPriceCents } from '@/lib/market-pricing'
import { localizationAction, marketSuggestionAction } from '@/lib/market-switch'
import { subscribeAction } from '@/lib/newsletter-actions'
import { PLAIN_FORM_ACTIONS, plainFormAction } from '@/lib/plain-form-actions'
import { recordConsentAction } from '@/lib/privacy-actions'
import { addBreakAction, buyBreakNowAction } from '@/lib/quantity-break-actions'
import { recommendationsResponse } from '@/lib/recommendations-route'
import { reorderToCart } from '@/lib/reorder'
import { submitReturnAction, uploadReturnPhotoAction } from '@/lib/return-actions'
import {
  claimVideoInput,
  exchangeRequestInput,
  returnRequestInput,
  warrantyRequestInput,
} from '@/lib/return-request-body'
import { sameOriginForm } from '@/lib/same-origin-form'
import { sameOrigin } from '@/lib/same-origin-json'
import { shopperAddressAction, shopperCancelAction } from '@/lib/self-service-actions'
import { withEvlog } from '@/lib/request-log'
import { requestedSections, sectionPagePath, validSectionId } from '@/lib/section-rendering'
import { inStore } from '@/lib/store-context'
import { cartActionFromRust, cartAddFromRust } from '@/lib/storefront-rs/cart'
import { themeActionFromRust } from '@/lib/storefront-rs/theme'

type Params = { params: Promise<{ storeId: string; action: string }> }

/**
 * Where an imported Shopify theme's forms and scripts land (the behaviour swap, see
 * `lib/liquid-shim.ts` and the swap table in `@commerce/core` theme-import). Each
 * action runs on our own feature: our cart, our subscriber list, our section renderer.
 * Nothing here emulates Shopify's API; the theme only keeps its look.
 */

const notFound = () => new Response('Not found', { status: 404 })

/** Back to the page the form was on (same origin only), with Shopify's `form_posted` flag. */
function backTo(req: Request, posted: string | null): Response {
  const referer = req.headers.get('referer')
  const self = new URL(req.url)
  let target = new URL('/', self)
  if (referer) {
    const from = new URL(referer)
    if (from.host === req.headers.get('host')) target = new URL(from.pathname + from.search, self)
  }
  if (posted) target.searchParams.set('form_posted', posted)
  return new Response(null, { status: 303, headers: { location: target.pathname + target.search } })
}

/**
 * Where a server action's `redirect()` was sending the browser (its `NEXT_REDIRECT;type;url;status;`
 * digest), so a plain form post can follow it with a 303. Null for any other error.
 */
function redirectTarget(err: unknown): string | null {
  const digest = (err as { digest?: unknown } | null)?.digest
  if (typeof digest !== 'string' || !digest.startsWith('NEXT_REDIRECT;')) return null
  return digest.split(';').slice(2, -2).join(';') || null
}

/** `returnsContent.form.errors` words the return form's theme actions answer with themselves. */
const RETURN_PHOTO_FAILED = 'The photo could not be uploaded. Please try again.'
const RETURN_GENERIC = 'Something went wrong. Please try again.'

const wantsJson = (req: Request) => (req.headers.get('accept') ?? '').includes('application/json')

/** `id` + `quantity` from a theme's product form, or the several `items` its script sends. */
async function cartLines(req: Request): Promise<{ id: string; quantity: number }[]> {
  const type = req.headers.get('content-type') ?? ''
  if (type.includes('application/json')) {
    const body = (await req.json().catch(() => null)) as {
      id?: unknown
      quantity?: unknown
      items?: { id?: unknown; quantity?: unknown }[]
    } | null
    const items = body?.items ?? (body ? [body] : [])
    return items.flatMap((i) =>
      typeof i.id === 'string' || typeof i.id === 'number'
        ? [{ id: String(i.id), quantity: Number(i.quantity) || 1 }]
        : [],
    )
  }
  const form = await req.formData().catch(() => null)
  // Several at once (a product with its ticked accessories): `items[0][id]`, `items[0][quantity]`.
  const items = [...(form?.entries() ?? [])].flatMap(([key, id]) => {
    const at = /^items\[(\d+)\]\[id\]$/.exec(key)?.[1]
    if (!at || typeof id !== 'string' || !id) return []
    return [{ id, quantity: Number(form?.get(`items[${at}][quantity]`)) || 1 }]
  })
  if (items.length > 0) return items
  const id = form?.get('id')
  return typeof id === 'string' && id ? [{ id, quantity: Number(form?.get('quantity')) || 1 }] : []
}

export const POST = withEvlog(async (req: Request, { params }: Params) => {
  const { storeId, action } = await params
  if (action === 'cart-add') {
    // `STOREFRONT_RS_ACTIONS=cart`: the Rust server adds it; null means Next does it here.
    const rust = await cartAddFromRust(req)
    if (rust) return rust
    const lines = await cartLines(req)
    if (lines.length === 0) return new Response('Choose a product', { status: 422 })
    // Why it was refused, in the shopper's words; never the words of an error of ours.
    let reason: string | null = null
    /** The line being added: the id its form has, so the page can show the reason there. */
    let at = ''
    try {
      for (const line of lines.slice(0, 20)) {
        at = line.id
        // Themes post the whole-number id they were shown; our cart wants the variant's UUID.
        const variantId = await inStore(storeId, (tx) => resolveThemeVariantId(tx, line.id))
        if (!variantId) throw new Error('unknown variant')
        const refused = await addLineAction(variantId, Math.min(line.quantity, 99))
        if (refused) {
          reason = refused.error
          break
        }
      }
    } catch {
      reason = (await requestCartWords()).failed
    }
    if (reason) {
      // Shopify's shape: themes read `description` or `message`.
      if (wantsJson(req)) {
        return Response.json({ status: 422, message: reason, description: reason }, { status: 422 })
      }
      // A plain form post: back to its page, which shows the reason (`lib/liquid-shim.ts`).
      const back = backTo(req, null)
      back.headers.set(
        'set-cookie',
        `${CART_REFUSED_COOKIE}=${encodeURIComponent(`${at}|${reason}`)}; Path=/; Max-Age=60; SameSite=Lax`,
      )
      return back
    }
    return wantsJson(req)
      ? Response.json({ ok: true })
      : new Response(null, { status: 303, headers: { location: '/cart' } })
  }
  // Buy it now on a plain product page (`lib/plain-html/main-product/island.ts`): a cart of its
  // own holding this line, and where its checkout opens, as the React button's action does.
  if (action === 'buy-now') {
    // `STOREFRONT_RS_ACTIONS=cart`: the Rust server opens it; null means Next does it here.
    const rust = await cartActionFromRust(req, 'theme/buy-now')
    if (rust) return rust
    const body = (await req.json().catch(() => null)) as {
      id?: unknown
      quantity?: unknown
      pay?: unknown
    } | null
    const raw = typeof body?.id === 'string' || typeof body?.id === 'number' ? String(body.id) : ''
    const variantId = raw ? await inStore(storeId, (tx) => resolveThemeVariantId(tx, raw)) : null
    if (!variantId) return new Response('Choose a product', { status: 422 })
    const quantity = Math.min(99, Math.max(1, Math.floor(Number(body?.quantity)) || 1))
    try {
      // The EMI sheet's "Buy with EMI" names the way to pay (`openBuyNow` checks it).
      const pay = typeof body?.pay === 'string' ? body.pay : null
      const result = await openBuyNow(storeId, [{ variantId, quantity }], pay)
      if ('href' in result) return Response.json(result)
      return Response.json({ status: 422, description: result.error }, { status: 422 })
    } catch {
      const failed = (await requestCartWords()).failed
      return Response.json({ status: 422, description: failed }, { status: 422 })
    }
  }
  // A Quantity breaks tier on a plain product page (`plain-html/main-product/breaks.ts`): the
  // same server actions as React's tier cards, which check the deal and price it again.
  if (action === 'break-add' || action === 'break-buy-now') {
    const rust = await cartActionFromRust(
      req,
      action === 'break-add' ? 'theme/break-add' : 'theme/break-buy-now',
    )
    if (rust) return rust
    const body = (await req.json().catch(() => null)) as {
      dealId?: unknown
      productId?: unknown
      lines?: unknown
      extras?: unknown
      pay?: unknown
    } | null
    const args = [
      String(body?.dealId ?? ''),
      String(body?.productId ?? ''),
      (Array.isArray(body?.lines) ? body.lines : []) as { variantId: string; quantity: number }[],
    ] as const
    const extras = (body?.extras ?? null) as Parameters<typeof addBreakAction>[3]
    if (action === 'break-add') return Response.json((await addBreakAction(...args, extras)) ?? {})
    const pay = typeof body?.pay === 'string' ? body.pay : null
    return Response.json(await buyBreakNowAction(...args, pay, extras))
  }
  // The cart page the Rust storefront draws (`storefront-rs` `own/cart.rs`, `blocks/cart.rs`): its
  // steppers, Remove and the discount code field call the same server actions React's cart page
  // does (each asks Rust first while `STOREFRONT_RS_ACTIONS` names `cart`). JSON, same origin.
  if (action === 'cart-quantity' || action === 'discount-apply' || action === 'discount-remove') {
    if (!sameOrigin(req)) return new Response('Forbidden', { status: 403 })
    const body = ((await req.json().catch(() => null)) ?? {}) as Record<string, unknown>
    if (action === 'cart-quantity') {
      const lineId = typeof body.lineId === 'string' ? body.lineId.slice(0, 64) : ''
      const quantity = Math.min(999, Math.max(0, Math.floor(Number(body.quantity)) || 0))
      if (!lineId) return Response.json({ error: 'invalid' }, { status: 422 })
      await setQuantityAction(lineId, quantity)
      return Response.json({})
    }
    if (action === 'discount-apply') {
      const code = typeof body.code === 'string' ? body.code.slice(0, 64) : ''
      if (!code.trim()) return Response.json({ ok: false, reason: 'invalid' })
      return Response.json(await applyDiscountAction(code))
    }
    await removeDiscountAction()
    return Response.json({ ok: true })
  }
  if (action === 'newsletter') {
    // `STOREFRONT_RS_ACTIONS=theme`: the Rust server does it; null means Next does it here.
    const rust = await themeActionFromRust(req, 'theme/newsletter')
    if (rust) return rust
    const form = await req.formData().catch(() => null)
    const email = form?.get('contact[email]') ?? form?.get('email')
    const data = new FormData()
    if (typeof email === 'string') data.set('email', email)
    const result = await subscribeAction({ status: 'idle' } as NewsletterState, data)
    return backTo(req, result.status === 'done' ? 'customer' : 'customer_error')
  }
  // Sign out on an account page the Rust storefront draws (`storefront-rs` `render/account/`):
  // React's button is a server-action form (`signOutAction`), which plain HTML cannot post to.
  // The same sign-out, then home with a 303 so the browser asks for it with GET.
  if (action === 'sign-out') {
    if (!sameOriginForm(req)) return new Response('Forbidden', { status: 403 })
    const token = await readCustomerToken()
    if (token) await inStore(storeId, (tx) => revokeCustomerSession({ storeId, tx }, token))
    await clearCustomerToken()
    revalidatePath('/', 'layout')
    return new Response(null, { status: 303, headers: { location: '/' } })
  }
  // Buy again on an account page the Rust storefront draws: React's button is a server action
  // with the order number sealed in (`reorderAction`). The same work (`lib/reorder.ts`) for the
  // session's shopper, who can only reorder their own orders; then a 303 to where it says.
  if (action === 'reorder') {
    if (!sameOriginForm(req)) return new Response('Forbidden', { status: 403 })
    const raw = (await req.formData().catch(() => null))?.get('number')
    const number = typeof raw === 'string' && /^[1-9]\d{0,8}$/.test(raw) ? Number(raw) : 0
    if (!number) return new Response('Choose an order', { status: 422 })
    const me = await currentCustomer(storeId)
    const to = me ? await reorderToCart(storeId, me.id, number) : '/account/login'
    return new Response(null, { status: 303, headers: { location: to } })
  }
  // "Leave a review" on an account order page the Rust storefront draws: React's sheet calls a
  // server action (`leaveReviewAction`), which a plain script cannot. The same action for the
  // session's shopper (it checks the order, the product and the app again); its answer as JSON.
  if (action === 'review-leave') {
    if (!sameOriginForm(req)) return new Response('Forbidden', { status: 403 })
    const form = await req.formData().catch(() => null)
    if (!form) return Response.json({ ok: false, error: 'generic' })
    return Response.json(await leaveReviewAction(form))
  }
  // "Cancel order" on an account order page the Rust storefront draws: React's form calls a
  // server action (`shopperCancelAction`). The same action for the session's shopper (it checks
  // every rule again under a lock); its answer as JSON.
  if (action === 'order-cancel') {
    if (!sameOriginForm(req)) return new Response('Forbidden', { status: 403 })
    const form = await req.formData().catch(() => null)
    const raw = form?.get('number')
    const number = typeof raw === 'string' && /^[1-9]\d{0,8}$/.test(raw) ? Number(raw) : 0
    if (!form || !number) return Response.json({ ok: false, error: 'Choose an order.' })
    const text = (k: string) => {
      const v = form.get(k)
      return typeof v === 'string' ? v : ''
    }
    return Response.json(
      await shopperCancelAction(number, { reason: text('reason'), note: text('note') }, null),
    )
  }
  // "Change address" on the same page: React's address form calls `shopperAddressAction`. The
  // same action for the session's shopper; errors come back per field (`form` for the whole).
  if (action === 'order-address') {
    if (!sameOriginForm(req)) return new Response('Forbidden', { status: 403 })
    const form = await req.formData().catch(() => null)
    const raw = form?.get('number')
    const number = typeof raw === 'string' && /^[1-9]\d{0,8}$/.test(raw) ? Number(raw) : 0
    if (!form || !number) {
      return Response.json({ ok: false, errors: { form: 'Choose an order.' } })
    }
    const values: Record<string, string> = {}
    for (const k of ['name', 'phone', 'line1', 'line2', 'city', 'stateCode', 'pincode']) {
      const v = form.get(k)
      values[k] = typeof v === 'string' ? v : ''
    }
    return Response.json(await shopperAddressAction(number, values, null))
  }
  // "Pay balance" on an account order page the Rust storefront draws: React's form is a server
  // action with the order number and view token sealed in (`payBalanceAction`). The same action
  // for the session's shopper (no token: it serves only the signed-in owner, `accessibleOrderId`);
  // where its `redirect()` goes (the gateway, the pay page or the thank-you page) as a 303, so the
  // browser follows it with GET as it does after a server action.
  if (action === 'balance-pay') {
    if (!sameOriginForm(req)) return new Response('Forbidden', { status: 403 })
    const raw = (await req.formData().catch(() => null))?.get('number')
    const number = typeof raw === 'string' && /^[1-9]\d{0,8}$/.test(raw) ? Number(raw) : 0
    if (!number) return new Response('Choose an order', { status: 422 })
    try {
      await payBalanceAction(number, null)
    } catch (err) {
      const to = redirectTarget(err)
      if (!to) throw err
      return new Response(null, { status: 303, headers: { location: to } })
    }
    return new Response(null, { status: 303, headers: { location: `/account/orders/${number}` } })
  }
  // The return request form on an account page the Rust storefront draws: React's form calls
  // server actions, which a plain script cannot. The same actions for the session's shopper (the
  // store from the proxy, the shopper from the session, never from the post); answers as JSON.
  // A photo (`uploadReturnPhotoAction`: its rate limit, types and size) as soon as it is picked:
  if (action === 'return-photo') {
    if (!sameOriginForm(req)) return new Response('Forbidden', { status: 403 })
    const form = await req.formData().catch(() => null)
    if (!form) return Response.json({ ok: false, error: RETURN_PHOTO_FAILED })
    try {
      return Response.json(await uploadReturnPhotoAction(form))
    } catch (err) {
      // Signed out meanwhile: the action sends the shopper to sign in.
      const to = redirectTarget(err)
      if (!to) throw err
      return Response.json({ ok: false, error: RETURN_PHOTO_FAILED, to })
    }
  }
  // ...and the request (`submitReturnAction`, which checks every rule again and, once sent,
  // redirects to the order with its notice: that address comes back as `to`).
  if (action === 'return-request') {
    if (!sameOriginForm(req)) return new Response('Forbidden', { status: 403 })
    const input = returnRequestInput(await req.json().catch(() => null))
    if (!input) return Response.json({ ok: false, error: RETURN_GENERIC })
    try {
      const r = await submitReturnAction(input)
      return Response.json({ ok: false, error: r?.error ?? RETURN_GENERIC })
    } catch (err) {
      const to = redirectTarget(err)
      if (!to) throw err
      return Response.json({ ok: true, to })
    }
  }
  // The exchange form (`submitExchangeAction`: the window, the units, the stock, the shopper's own
  // address). Sent, it redirects to the request's page (`to`); the wanted size gone meanwhile
  // comes back as `soldOut` with the variant's title, as React's form reads it.
  if (action === 'exchange-request') {
    if (!sameOriginForm(req)) return new Response('Forbidden', { status: 403 })
    const input = exchangeRequestInput(await req.json().catch(() => null))
    if (!input) return Response.json({ ok: false, error: RETURN_GENERIC })
    try {
      const r = await submitExchangeAction(input)
      return Response.json(
        r?.soldOut
          ? { ok: false, error: r.error, soldOut: r.soldOut }
          : { ok: false, error: r?.error || RETURN_GENERIC },
      )
    } catch (err) {
      const to = redirectTarget(err)
      if (!to) throw err
      return Response.json({ ok: true, to })
    }
  }
  // The warranty claim form: a video over the relay size gets its upload ticket here
  // (`startClaimVideoAction`: the shop's claim gate, type and size) and goes straight to storage;
  // smaller files post to `/account/claim-files` as React's form does.
  if (action === 'claim-video') {
    if (!sameOriginForm(req)) return new Response('Forbidden', { status: 403 })
    const input = claimVideoInput(await req.json().catch(() => null))
    if (!input) return Response.json({ ok: false, error: RETURN_GENERIC })
    return Response.json(await startClaimVideoAction(input))
  }
  // ...and the claim (`submitWarrantyAction`: the cover, the claim rules, the proof, the shopper's
  // own address). Sent, it redirects to the request's page (`to`).
  if (action === 'warranty-request') {
    if (!sameOriginForm(req)) return new Response('Forbidden', { status: 403 })
    const input = warrantyRequestInput(await req.json().catch(() => null))
    if (!input) return Response.json({ ok: false, error: RETURN_GENERIC })
    try {
      const r = await submitWarrantyAction(input)
      return Response.json({ ok: false, error: r?.error || RETURN_GENERIC })
    } catch (err) {
      const to = redirectTarget(err)
      if (!to) throw err
      return Response.json({ ok: true, to })
    }
  }
  if (action === 'contact') {
    // `STOREFRONT_RS_ACTIONS=theme`: the Rust server does it; null means Next does it here.
    const rust = await themeActionFromRust(req, 'theme/contact')
    if (rust) return rust
    const form = await req.formData().catch(() => null)
    if (!form) return backTo(req, 'contact_error')
    const referer = req.headers.get('referer')
    const path = referer ? new URL(referer).pathname : ''
    const outcome = await submitContact(form, path)
    return backTo(req, outcome === 'posted' ? 'contact' : 'contact_error')
  }
  // The cookie banner's answer on a plain HTML page (`lib/plain-html/islands.ts`): the proof row
  // and the cookie, as the React consent manager's action stores them.
  if (action === 'consent') {
    const body = (await req.json().catch(() => null)) as {
      analytics?: unknown
      marketing?: unknown
    } | null
    return Response.json(
      await recordConsentAction({
        analytics: body?.analytics === true,
        marketing: body?.marketing === true,
      }),
    )
  }
  // Customize's "Theme scripts" canvas: unsaved sections rendered here (`lib/liquid-editor-sections.ts`).
  if (action === 'editor-sections') return editorSectionsResponse(req, storeId)
  // The theme's country and language selector: the shopper's market (`lib/market-switch.ts`).
  if (action === 'localization') {
    // `STOREFRONT_RS_ACTIONS=theme`: the Rust server does it (`storefront-rs`
    // `actions/localization.rs`, the same as `switchMarket`); null means Next does it here.
    const rust = await themeActionFromRust(req, 'theme/localization')
    if (rust) return rust
    return localizationAction(req, storeId)
  }
  // The PIN code check on a plain or Rust-drawn product page: the Rust server answers it while
  // `STOREFRONT_RS_ACTIONS` names `delivery` (`storefront-rs` `actions/delivery_estimate.rs`, the
  // same answer as `estimateDeliveryAction`); null means Next answers it below.
  if (action === 'island-delivery' && sameOrigin(req)) {
    const rust = await cartActionFromRust(req, 'theme/delivery')
    if (rust) return rust
  }
  // The buttons of the emailed-link pages, track order and the first returns steps, posted as
  // plain HTML forms by pages drawn without React (`lib/plain-form-actions.ts`): the same
  // functions the React pages' server actions run. Same origin only.
  const plain = await plainFormAction(req, action)
  if (plain) return plain
  // The account pages' forms on pages the Rust storefront draws (`lib/account-form-actions.ts`):
  // the same functions the React pages' server actions run, for the session's shopper.
  const account = await accountFormAction(req, storeId, action)
  if (account) return account
  // Their script-only twins (the Points page's birthday card...): JSON answers.
  const accountJson = await accountJsonAction(req, storeId, action)
  if (accountJson) return accountJson
  // Back in stock's Notify me on a Rust-drawn or plain product page: the Rust server answers it
  // while `STOREFRONT_RS_ACTIONS` names `theme` (`storefront-rs` `actions/notify.rs`, the same
  // answer as `notifyMeAction`); null means Next answers it below.
  if (action === 'island-notify' && sameOrigin(req)) {
    const rust = await themeActionFromRust(req, 'theme/notify')
    if (rust) return rust
  }
  // The buy box island on a Hono product page (`lib/hono-island/actions.ts`).
  const island = await islandAction(req, action)
  if (island) return island
  return notFound()
})

export const GET = withEvlog(async (req: Request, { params }: Params) => {
  const { storeId, action } = await params
  // A plain form action changes something, so it never answers a GET (a link scanner's visit).
  if (
    PLAIN_FORM_ACTIONS.has(action) ||
    ACCOUNT_FORM_ACTIONS.has(action) ||
    ACCOUNT_JSON_ACTIONS.has(action)
  ) {
    return new Response('Method not allowed', { status: 405, headers: { allow: 'POST' } })
  }
  if (action === 'cart') {
    const rust = await cartActionFromRust(req, 'theme/cart')
    if (rust) return rust
    // The total as the theme's Liquid prices are: the market's currency, in hundredths.
    const cart = await cartCountAction()
    return Response.json({
      ...cart,
      total_price: await requestPriceCents(storeId, cart.total_price),
    })
  }
  // The Cart drawer & upsells app's drawer data, as `cartUpsellDrawerAction` answers it (null
  // when the app is not live): from the Rust server while `STOREFRONT_RS_ACTIONS` names
  // `drawer`, else here. A plain GET, so it never waits behind the page's server actions.
  if (action === 'cart-drawer') {
    const rust = await cartActionFromRust(req, 'theme/cart-drawer')
    if (rust) return rust
    return Response.json(await cartUpsellDrawerAction(), {
      headers: { 'cache-control': 'private, no-store' },
    })
  }
  // The "Shopping from …?" banner: this visitor's market suggestion, never cached.
  if (action === 'market-suggestion') {
    // `STOREFRONT_RS_ACTIONS=theme`: from the Rust server (`actions/localization.rs`, the same
    // answer as `marketSuggestion`); null means Next answers it here.
    const rust = await themeActionFromRust(req, 'theme/market-suggestion')
    if (rust) return rust
    return marketSuggestionAction(req, storeId)
  }
  // Older pages' shim sent recommendations here; the store-domain route answers them now.
  if (action === 'recommendations') return recommendationsResponse(req, storeId, false)
  if (action === 'section') {
    const url = new URL(req.url)
    const path = sectionPagePath(req)
    const list = url.searchParams.get('sections')
    // `?sections=a,b`: JSON keyed by every section asked for, null for one there is none of.
    if (list !== null && !url.searchParams.has('section_id')) {
      const ids = requestedSections(list)
      if (ids.length === 0) return notFound()
      const rendered = await inStore(storeId, async (tx) => {
        const out: Record<string, string | null> = {}
        for (const id of ids) {
          out[id] = validSectionId(id)
            ? await renderStaticLiquidSection(tx, storeId, id, path)
            : null
        }
        return out
      })
      return Response.json(rendered)
    }
    const type = url.searchParams.get('section_id') ?? ''
    if (!validSectionId(type)) return notFound()
    const html = await inStore(storeId, (tx) => renderStaticLiquidSection(tx, storeId, type, path))
    if (html === null) return notFound()
    // `?section_id=` asks for the HTML itself; a page from before the list (`&sections=1`) for
    // JSON keyed by that one section.
    return url.searchParams.get('sections')
      ? Response.json({ [type]: html })
      : new Response(html, { headers: { 'content-type': 'text/html; charset=utf-8' } })
  }
  return notFound()
})
