/**
 * Cart steps of the shopper check: card Add to cart, product page Add to cart, the cart page's
 * steppers and Remove, Checkout (loaded, never filled in), and the cleanup that empties the cart.
 * Every add is exactly one click; the cart count must rise by exactly one.
 */
import type { BrowserContext, Locator, Page, Response } from 'playwright'
import { inStockPaths } from './flows-browse'
import {
  cartState,
  dismissOverlays,
  firstVisible,
  go,
  type Options,
  pathOf,
  type RunState,
  shimConfig,
  sleep,
  totalsText,
  waitCartChange,
} from './helpers'
import { fail, skip, warn } from './recorder'

type Facts = Record<string, unknown>
type CartMsg = { wcCart: string; drawer?: boolean; openOnAdd?: boolean }

/** Record the Cart & upsell frame's messages (`wcCart`) in every page of the context. */
export const MESSAGE_SPY = `window.__shopCheck = [];
window.addEventListener('message', function (e) {
  if (e.data && typeof e.data.wcCart === 'string') window.__shopCheck.push(e.data);
});`

const frameMessages = (page: Page) =>
  page.evaluate(
    () => ((window as unknown as { __shopCheck?: unknown[] }).__shopCheck ?? []) as CartMsg[],
  )

/** Watch the drawer frame's document answers (`/cart/drawer-frame`, rewritten to `/-d/<store>`). */
function frameWatch(page: Page) {
  const seen: { status: number; url: string }[] = []
  const on = (res: Response) => {
    const u = res.url()
    if (
      res.request().resourceType() === 'document' &&
      (/\/cart\/drawer-frame/.test(u) || /\/-d\//.test(u))
    ) {
      seen.push({ status: res.status(), url: u })
    }
  }
  page.on('response', on)
  return { seen, stop: () => page.off('response', on) }
}

/** After an add: the count must rise by exactly one and stay there. */
async function expectPlusOne(
  ctx: BrowserContext,
  o: Options,
  before: number,
  problems: string[],
  f: Facts,
) {
  await waitCartChange(ctx, o.base, before, 8000)
  await sleep(1500) // a second add would land in this window
  const after = await cartState(ctx, o.base)
  f.countBefore = before
  f.countAfter = after.count
  const delta = after.count - before
  if (delta !== 1)
    problems.push(`cart count went ${before} -> ${after.count} (expected +1 exactly)`)
  return delta
}

/** Is the Cart & upsell drawer showing (Rust/plain frame, or the React drawer)? */
async function drawerOpen(page: Page) {
  if (await page.locator('#wc-cart-frame.is-open').count()) return 'frame'
  const dialog = await firstVisible(page, [
    '[role="dialog"]:has-text("cart")',
    'aside:has-text("Your cart")',
    '[data-cart-drawer][open]',
  ])
  return dialog ? 'drawer' : ''
}

export async function cardAdd(
  ctx: BrowserContext,
  page: Page,
  o: Options,
  st: RunState,
  phone: boolean,
  f: Facts,
) {
  await go(page, `${o.base}${o.collection}`)
  await dismissOverlays(page)
  const shim = await shimConfig(page)
  f.cartFrame = shim.cartFrame
  f.cartStay = shim.cartStay
  const button = await pickCardButton(page)
  if (!button) return fail('no enabled card Add to cart button')
  const product = await button.evaluate((b) => {
    let el: HTMLElement | null = b as HTMLElement
    while (el && el !== document.body) {
      el = el.parentElement
      const a = el?.querySelector<HTMLAnchorElement>('a[href*="/products/"]')
      if (a) {
        el?.setAttribute('data-shop-check-card', '1')
        return new URL(a.href, location.href).pathname
      }
    }
    return null
  })
  st.cardProduct = product
  f.product = product
  await button.evaluate((b) => b.setAttribute('data-shop-check-button', '1'))
  const card = page.locator('[data-shop-check-card="1"]').first()
  await card.scrollIntoViewIfNeeded().catch(() => {})
  if (!phone) await card.hover({ timeout: 5000 }).catch(() => {})
  await sleep(300)

  const before = (await cartState(ctx, o.base)).count
  const urlBefore = page.url().split('#')[0]
  const watch = frameWatch(page)
  const problems: string[] = []
  try {
    await button.click({ timeout: 6000 })
  } catch (err) {
    watch.stop()
    return fail(`could not click the card button: ${(err as Error).message.split('\n')[0]}`)
  }
  st.added += 1

  // Label.
  const btn = page.locator('[data-shop-check-button="1"]')
  let label = ''
  const until = Date.now() + 6000
  while (Date.now() < until) {
    label = ((await btn.textContent().catch(() => '')) ?? '').trim()
    if (o.addedLabel.test(label)) break
    await sleep(250)
  }
  f.label = label
  if (!o.addedLabel.test(label))
    problems.push(`button reads "${label || '(gone)'}", not ${o.addedLabel}`)

  const delta = await expectPlusOne(ctx, o, before, problems, f)
  if (delta === 0) st.added -= 1
  await sleep(Math.max(0, 3000 - 1500))
  const urlAfter = page.url().split('#')[0]
  f.urlAfter = urlAfter
  if (urlAfter !== urlBefore) problems.push(`page moved to ${pathOf(urlAfter)}`)

  // Cart & upsell frame.
  if (shim.cartFrame === true) {
    const made = await page
      .waitForSelector('#wc-cart-frame', { state: 'attached', timeout: 6000 })
      .catch(() => null)
    await sleep(500)
    f.frame = watch.seen
    if (!made) problems.push('cartFrame:true but #wc-cart-frame was never made')
    else {
      const first = watch.seen[0]
      const src = await page.locator('#wc-cart-frame').getAttribute('src')
      f.frameSrc = src
      if (!first) problems.push(`drawer frame ${src} sent no document answer`)
      else if (first.status !== 200)
        problems.push(`drawer frame ${pathOf(first.url)} answered ${first.status}`)
      // Which drawer the frame says this shopper gets.
      let ready: CartMsg | undefined
      const end = Date.now() + 6000
      while (!ready && Date.now() < end) {
        ready = (await frameMessages(page)).find((m) => m.wcCart === 'ready')
        if (!ready) await sleep(300)
      }
      f.frameReady = ready ?? null
      st.drawerLive = ready ? ready.drawer === true : false
      if (ready?.drawer && ready.openOnAdd) {
        const shown = await page
          .waitForSelector('#wc-cart-frame.is-open', { timeout: 6000 })
          .catch(() => null)
        f.drawerOpened = !!shown
        if (!shown)
          problems.push('drawer is live (Open on add) but the frame never showed (is-open) in 6 s')
      } else if (first?.status === 200 && !ready)
        problems.push('drawer frame loaded but never said ready in 6 s')
    }
    await page.keyboard.press('Escape').catch(() => {})
  }
  watch.stop()
  if (problems.length) fail(problems.join('; '))
  const frameNote =
    shim.cartFrame === true
      ? `, frame ${watch.seen[0]?.status ?? '?'}${f.drawerOpened ? ', drawer opened' : ''}`
      : ''
  return `+1 exactly, "${label}", stayed on page${frameNote}`
}

/** The product's own Add to cart: exact label, not a card's (`data-variant-id`), not in header/footer/drawer. */
async function mainAddButton(page: Page): Promise<Locator | null> {
  const all = page
    .locator('button:not([data-variant-id]), [name="add"]')
    .filter({ hasText: /^\s*add to cart\s*$/i })
  const n = Math.min(await all.count(), 20)
  for (let i = 0; i < n; i++) {
    const b = all.nth(i)
    if (!(await b.isVisible().catch(() => false))) continue
    if (
      await b.evaluate(
        (el) => !el.closest('header, footer, [role="dialog"], [data-shop-check-card]'),
      )
    )
      return b
  }
  return null
}

async function pickCardButton(page: Page): Promise<Locator | null> {
  for (const sel of [
    'main button[data-variant-id]:not([disabled])',
    'main button:has-text("Add to cart"):not([disabled])',
  ]) {
    const all = page.locator(sel)
    const n = Math.min(await all.count(), 40)
    for (let i = 0; i < n; i++) {
      const b = all.nth(i)
      const inCard = await b.evaluate((el) => !el.closest('header, footer, [role="dialog"]'))
      if (inCard) return b
    }
  }
  return null
}

export async function productPage(
  ctx: BrowserContext,
  page: Page,
  o: Options,
  st: RunState,
  f: Facts,
) {
  let path = o.product ? (o.product.startsWith('/') ? o.product : `/products/${o.product}`) : null
  if (!path) {
    if (!st.inStock.length) {
      await go(page, `${o.base}${o.collection}`)
      st.inStock = await inStockPaths(page)
    }
    path = st.inStock.find((p) => p !== st.cardProduct) ?? st.inStock[0] ?? null
  }
  if (!path) return fail('no in-stock product found to open')
  f.product = path
  const json = await ctx.request.get(`${o.base}${path}.js`).catch(() => null)
  const data = json?.ok()
    ? ((await json.json()) as { variants?: { option1?: string; available?: boolean }[] })
    : null
  const variants = data?.variants ?? []
  f.variants = variants.length

  const res = await go(page, `${o.base}${path}`)
  f.status = res?.status() ?? 0
  f.render = res?.headers()['x-storefront-render'] ?? null
  if (f.status !== 200) fail(`${path} answered ${f.status}`)
  await dismissOverlays(page)
  const problems: string[] = []

  if (variants.length > 1) {
    const values = [...new Set(variants.map((v) => v.option1).filter(Boolean))] as string[]
    let shown = 0
    for (const v of values.slice(0, 6)) {
      const hit = page.locator('main').getByText(v, { exact: true })
      const n = Math.min(await hit.count(), 5)
      for (let i = 0; i < n; i++)
        if (
          await hit
            .nth(i)
            .isVisible()
            .catch(() => false)
        ) {
          shown++
          break
        }
      if (
        !shown &&
        (await page.locator(`main option:text-is("${v.replace(/"/g, '\\"')}")`).count())
      )
        shown++
    }
    f.pickerValuesShown = shown
    if (shown < Math.min(2, values.length))
      problems.push(`${variants.length} variants but no picker showing their options`)
  }

  const add = await mainAddButton(page)
  if (!add) return fail(problems.concat('no main Add to cart button').join('; '))
  if (await add.isDisabled())
    return fail(problems.concat('main Add to cart is disabled').join('; '))
  const before = (await cartState(ctx, o.base)).count
  const urlBefore = page.url().split('#')[0]
  await add.click({ timeout: 6000 })
  st.added += 1
  const delta = await expectPlusOne(ctx, o, before, problems, f)
  if (delta === 0) st.added -= 1
  await sleep(1500)
  const urlAfter = page.url().split('#')[0]
  if (urlAfter !== urlBefore) problems.push(`page moved to ${pathOf(urlAfter)}`)
  const opened = await drawerOpen(page)
  f.drawer = opened || 'none'
  if (st.drawerLive && !opened)
    problems.push('Cart & upsell drawer is live but did not open after the add')
  await page.keyboard.press('Escape').catch(() => {})
  if (problems.length) fail(problems.join('; '))
  return `${path}: +1 exactly, stayed on page, drawer ${opened || 'not shown'}${variants.length > 1 ? `, picker ok (${variants.length} variants)` : ''}, render ${f.render ?? 'n/a'}`
}

const PLUS = [
  'main button[aria-label*="increase" i]',
  'main button[name="plus"]',
  'main button:text-is("+")',
]
const MINUS = [
  'main button[aria-label*="decrease" i]',
  'main button[name="minus"]',
  'main button:text-is("-")',
  'main button:text-is("−")',
]
const REMOVE = [
  'main button[aria-label*="remove" i]',
  'main a[aria-label*="remove" i]',
  'main button:has-text("Remove")',
  'main a:has-text("Remove")',
  'main cart-remove-button a',
]

/**
 * Click a cart page control and, when the page reloads itself after the change (the Rust cart
 * page does: `own/cart.rs`, `blocks/cart_script.js`), wait for the new page before going on.
 */
async function clickMaybeReload(page: Page, control: Locator) {
  const reloaded = page
    .waitForEvent('framenavigated', { predicate: (f) => f === page.mainFrame(), timeout: 4000 })
    .then(() => page.waitForLoadState('load', { timeout: 15_000 }))
    .catch(() => {})
  await control.click({ timeout: 5000 })
  await reloaded
}

async function waitTotals(page: Page, from: string, ms = 6000) {
  const until = Date.now() + ms
  let now = await totalsText(page)
  while (now === from && Date.now() < until) {
    await sleep(300)
    now = await totalsText(page)
  }
  return now
}

export async function cartPage(ctx: BrowserContext, page: Page, o: Options, f: Facts) {
  const res = await go(page, `${o.base}/cart`)
  f.status = res?.status() ?? 0
  f.render = res?.headers()['x-storefront-render'] ?? null
  if (f.status !== 200) fail(`/cart answered ${f.status}`)
  await dismissOverlays(page)
  const s0 = await cartState(ctx, o.base)
  if (s0.count < 1) skip('cart is empty (earlier adds failed)')
  const problems: string[] = []
  const notes: string[] = []
  const t0 = await totalsText(page)
  f.totals0 = t0

  const plus = await firstEnabled(page, PLUS)
  if (plus === 'disabled')
    notes.push('+ is disabled on every line (stock or per-order limit), so +/- were not tried')
  else if (!plus) problems.push('no + button')
  else {
    await clickMaybeReload(page, plus)
    const s1 = await waitCartChange(ctx, o.base, s0.count)
    const t1 = await waitTotals(page, t0)
    f.totals1 = t1
    if (s1.count !== s0.count + 1) problems.push(`+ changed count ${s0.count} -> ${s1.count}`)
    else if (t1 === t0) problems.push('+ worked but the totals on the page did not change')
    else notes.push('+ ok')

    const minus = await firstEnabled(page, MINUS)
    if (!minus || minus === 'disabled') problems.push('no usable − button after +')
    else {
      const before = (await cartState(ctx, o.base)).count
      await clickMaybeReload(page, minus)
      const s2 = await waitCartChange(ctx, o.base, before)
      const t2 = await waitTotals(page, t1)
      if (s2.count !== before - 1) problems.push(`− changed count ${before} -> ${s2.count}`)
      else if (t2 === t1) problems.push('− worked but the totals on the page did not change')
      else notes.push('− ok')
    }
  }

  // Remove one line only when another stays for Checkout; else the cleanup checks Remove.
  const removes = page.locator(REMOVE.join(', '))
  const visible: Locator[] = []
  for (let i = 0; i < Math.min(await removes.count(), 20); i++)
    if (await removes.nth(i).isVisible()) visible.push(removes.nth(i))
  f.removeButtons = visible.length
  if (!visible.length) problems.push('no Remove button')
  else if (visible.length < 2) notes.push('Remove checked in cleanup (one line)')
  else {
    const before = await cartState(ctx, o.base)
    const tb = await totalsText(page)
    await clickMaybeReload(page, visible[0])
    const after = await waitCartChange(ctx, o.base, before.count)
    const ta = await waitTotals(page, tb)
    if (after.count >= before.count) problems.push('Remove did not lower the count')
    else if (ta === tb) problems.push('Remove worked but the totals on the page did not change')
    else notes.push('Remove ok')
  }
  if (problems.length) fail(problems.join('; '))
  if (notes.some((n) => n.includes('not tried'))) warn(notes.join(', '))
  return notes.join(', ')
}

/** The first visible, enabled match; 'disabled' when every visible match is disabled. */
async function firstEnabled(page: Page, selectors: string[]): Promise<Locator | 'disabled' | null> {
  let sawDisabled = false
  for (const sel of selectors) {
    const all = page.locator(sel)
    const n = Math.min(await all.count(), 20)
    for (let i = 0; i < n; i++) {
      const one = all.nth(i)
      if (!(await one.isVisible().catch(() => false))) continue
      const off = await one.evaluate(
        (el) => (el as HTMLButtonElement).disabled || el.getAttribute('aria-disabled') === 'true',
      )
      if (!off) return one
      sawDisabled = true
    }
  }
  return sawDisabled ? 'disabled' : null
}

export async function checkout(ctx: BrowserContext, page: Page, o: Options, f: Facts) {
  if (!pathOf(page.url()).endsWith('/cart')) await go(page, `${o.base}/cart`)
  if ((await cartState(ctx, o.base)).count < 1) skip('cart is empty, nothing to check out')
  const button = await firstVisible(page, [
    'main button:has-text("Check out")',
    'main a:has-text("Check out")',
    'main button:has-text("Checkout")',
    'main a:has-text("Checkout")',
    'main [name="checkout"]',
  ])
  if (!button) return fail('no Checkout button on the cart page')
  let doc: Response | null = null
  const on = (r: Response) => {
    if (
      r.request().isNavigationRequest() &&
      r.frame() === page.mainFrame() &&
      /\/checkout/.test(r.url())
    )
      doc = r
  }
  page.on('response', on)
  try {
    await Promise.all([
      page.waitForURL(/\/checkout/, { timeout: 20_000 }),
      button.click({ timeout: 5000 }),
    ])
    await page.waitForLoadState('domcontentloaded')
    await settle2(page)
  } finally {
    page.off('response', on)
  }
  const status = (doc as Response | null)?.status() ?? 0
  f.status = status
  f.url = pathOf(page.url())
  if (status && status !== 200) fail(`checkout answered ${status}`)
  const text = await page.locator('body').innerText()
  const total = /total/i.test(text) && /(₹|rs\.?\s?|\$|€|£)\s?\d/i.test(text)
  f.showsTotal = total
  if (!total) fail('checkout loaded but shows no total')
  return `checkout ${status || 'loaded'} with totals (nothing typed, not submitted)`
}

async function settle2(page: Page) {
  await page.waitForLoadState('networkidle', { timeout: 10_000 }).catch(() => {})
}

export async function cleanup(ctx: BrowserContext, page: Page, o: Options, st: RunState, f: Facts) {
  await go(page, `${o.base}/cart`)
  await dismissOverlays(page)
  let state = await cartState(ctx, o.base)
  f.before = state.count
  f.addedByCheck = st.added
  let rounds = 0
  while (state.count > 0 && rounds < 12) {
    rounds++
    const remove = await firstVisible(page, REMOVE)
    if (!remove) break
    await remove.click({ timeout: 5000 })
    state = await waitCartChange(ctx, o.base, state.count)
    await sleep(400)
  }
  f.after = state.count
  if (state.count > 0)
    fail(`cart still holds ${state.count} item(s) after ${rounds} Remove click(s)`)
  return `cart empty (removed ${f.before} item(s) in ${rounds} click(s))`
}
