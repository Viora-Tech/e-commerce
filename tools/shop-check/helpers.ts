/**
 * Page helpers for the shopper check: the cart count, the shim's config, card lists and the
 * "is it on screen" test. Read-only except where a step clicks on purpose.
 */
import type { BrowserContext, Locator, Page } from 'playwright'

export type CartState = { count: number; total: number }

/** Options for one run, after the store preset and the flags are merged. */
export type Options = {
  base: string
  store: string
  collection: string
  product: string | null
  search: string
  addedLabel: RegExp
  footerLimit: number
}

/** What one viewport's steps hand on to the next steps. */
export type RunState = {
  /** In-stock product paths seen on the collection page, in order. */
  inStock: string[]
  /** The product path whose card was added (so the product step picks another). */
  cardProduct: string | null
  /** The Cart & upsell drawer answered "drawer: true" from its frame. */
  drawerLive: boolean | null
  /** Lines the check put in the cart (for the cleanup report). */
  added: number
}

/** Open a page like a shopper: wait for the document, then let it settle. */
export async function go(page: Page, url: string) {
  const res = await page.goto(url, { waitUntil: 'domcontentloaded', timeout: 45_000 })
  await settle(page)
  return res
}

/**
 * The text around the cart's subtotal / total, to see that totals change. The Rust cart page
 * reloads itself after each change (`own/cart.rs`, `blocks/cart_script.js`), so a read that lands
 * during that reload waits for the new page and reads again.
 */
export async function totalsText(page: Page): Promise<string> {
  for (let attempt = 0; ; attempt++) {
    try {
      return await readTotals(page)
    } catch (err) {
      const navigating = /context was destroyed|navigation/i.test((err as Error).message)
      if (!navigating || attempt >= 3) throw err
      await page.waitForLoadState('domcontentloaded', { timeout: 15_000 }).catch(() => {})
    }
  }
}

function readTotals(page: Page): Promise<string> {
  return page.evaluate(() => {
    const els = [...document.querySelectorAll<HTMLElement>('main *')].filter((e) => {
      const own = [...e.childNodes]
        .filter((n) => n.nodeType === 3)
        .map((n) => n.textContent ?? '')
        .join('')
        .trim()
      return /^(subtotal|total|estimated total)\b/i.test(own) && e.offsetParent !== null
    })
    const el = els[0]
    return el
      ? (el.parentElement?.innerText ?? el.innerText).replace(/\s+/g, ' ').trim().slice(0, 200)
      : ''
  })
}

/**
 * The cart as the shop sees this browser's cookie. In the page, themes read `/cart.js`, which
 * the shim answers from `/theme-actions/cart`; outside the page we ask that route directly.
 */
export async function cartState(ctx: BrowserContext, base: string): Promise<CartState> {
  const res = await ctx.request.get(`${base}/theme-actions/cart`, {
    headers: { accept: 'application/json' },
  })
  if (!res.ok()) throw new Error(`cart read answered ${res.status()}`)
  const body = (await res.json()) as { item_count?: number; total_price?: number }
  return { count: Number(body.item_count ?? 0), total: Number(body.total_price ?? 0) }
}

/** Wait until the cart count is no longer `from` (or the time runs out); returns the last read. */
export async function waitCartChange(ctx: BrowserContext, base: string, from: number, ms = 8000) {
  const until = Date.now() + ms
  let last = await cartState(ctx, base)
  while (last.count === from && Date.now() < until) {
    await sleep(400)
    last = await cartState(ctx, base)
  }
  return last
}

/** The shim's config the plain page and Rust put in the HTML (`cartFrame`, `cartStay`), or null. */
export async function shimConfig(page: Page) {
  const html = await page.content()
  const frame = /"cartFrame":(true|false)/.exec(html)
  const stay = /"cartStay":(true|false)/.exec(html)
  return {
    cartFrame: frame ? frame[1] === 'true' : null,
    cartStay: stay ? stay[1] === 'true' : null,
  }
}

/** Product links of the listing, in page order, de-duplicated (inside `main` when there is one). */
export async function productLinks(page: Page): Promise<string[]> {
  return page.evaluate(() => {
    const root = document.querySelector('main') ?? document.body
    const seen = new Set<string>()
    const out: string[] = []
    for (const a of root.querySelectorAll<HTMLAnchorElement>('a[href*="/products/"]')) {
      if (a.closest('header, footer, [role="dialog"], #wc-cart-frame')) continue
      const path = new URL(a.href, location.href).pathname
      if (!seen.has(path)) {
        seen.add(path)
        out.push(path)
      }
    }
    return out
  })
}

/** The first locator in the list that is on screen now, or null. */
export async function firstVisible(page: Page, selectors: string[]): Promise<Locator | null> {
  for (const sel of selectors) {
    const all = page.locator(sel)
    const n = Math.min(await all.count(), 30)
    for (let i = 0; i < n; i++) {
      const one = all.nth(i)
      if (await one.isVisible().catch(() => false)) return one
    }
  }
  return null
}

/** Let late scripts settle without waiting forever on analytics that never go quiet. */
export async function settle(page: Page, ms = 8000) {
  await page.waitForLoadState('networkidle', { timeout: ms }).catch(() => {})
}

/**
 * Close whatever covers the page after load (sign-up pop-up, consent banner) the way a shopper
 * would: its close button or Escape. Never fills anything in.
 */
export async function dismissOverlays(page: Page) {
  await page.keyboard.press('Escape').catch(() => {})
  const close = await firstVisible(page, [
    '.signup-popup [aria-label*="close" i]',
    '[role="dialog"] button[aria-label*="close" i]',
    'button:has-text("No thanks")',
    'button:has-text("Accept")',
  ])
  if (close) await close.click({ timeout: 3000 }).catch(() => {})
}

export const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))

/** The path of a URL, without a trailing slash. */
export function pathOf(url: string) {
  return new URL(url).pathname.replace(/\/$/, '') || '/'
}
