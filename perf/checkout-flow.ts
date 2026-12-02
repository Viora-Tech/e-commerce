/**
 * Times the storefront checkout on a LOCAL production storefront with the cart made by
 * `bun perf/storefront-pages.ts --setup`: the delivery quote (PIN code typed until a shipping
 * price shows) and Place order (click until the thank-you or pay page). Places a real order in
 * the local database only.
 *
 *   bun perf/checkout-flow.ts [baseUrl]
 */
import { readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { chromium } from 'playwright'

const base = (process.argv[2] ?? 'http://localhost:3100').replace(/\/$/, '')
if (!/^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(base))
  throw new Error('Local storefront only')
const { cookie } = JSON.parse(readFileSync(`${tmpdir()}/koomerce-perf-storefront.json`, 'utf8'))
const b = await chromium.launch()
const ctx = await b.newContext()
const [n, v] = cookie.split('=')
await ctx.addCookies([{ name: n, value: v, url: base }])
const p = await ctx.newPage()
const errors: string[] = []
p.on('pageerror', (e) => errors.push(e.message.slice(0, 200)))
p.on('response', (r) => r.status() >= 500 && errors.push(`${r.status()} ${r.url()}`))
const t0 = Date.now()
await p.goto(`${base}/checkout`, { waitUntil: 'load' })
const pageMs = Date.now() - t0
// Contact step (guest): email, then phone and email again on the guest form, Continue.
await p.fill('#checkout-email', 'perf-test@example.com')
await p.getByRole('button', { name: 'Check out as guest' }).click()
await p.fill('#checkout-phone', '9000000001')
await p.fill('#checkout-email', 'perf-test@example.com')
await p.getByRole('button', { name: 'Continue', exact: true }).click()
// Address step.
await p.locator('#checkout-name').waitFor({ state: 'visible', timeout: 15_000 })
await p.fill('#checkout-name', 'Perf Test')
await p.fill('#checkout-line1', '5 Park Street')
await p.fill('#checkout-city', 'New Delhi')
const before = await p.locator('body').innerText()
const tq = Date.now()
await p.fill('#checkout-pincode', '110001')
await p.locator('#checkout-pincode').blur()
let quoteMs: number | null = null
for (let i = 0; i < 100; i++) {
  const text = await p.locator('body').innerText()
  if (!text.includes('Enter your PIN code') && text !== before) {
    quoteMs = Date.now() - tq
    break
  }
  await p.waitForTimeout(50)
}
// Address, then Delivery: each step's "Continue to ..." until the payment step is open.
for (let i = 0; i < 4; i++) {
  const step = p.getByRole('button', { name: /^Continue to / }).first()
  if (!(await step.isVisible().catch(() => false))) break
  await step.click()
  await p.waitForTimeout(800)
}
// The default payment option is kept (cash on delivery on the local store: no gateway keys).
const labels = await p.locator('label:has(input[name=payment])').allInnerTexts()
const chosen = await p
  .locator('input[name=payment]:checked')
  .first()
  .getAttribute('value')
  .catch(() => null)
const tp = Date.now()
await p
  .getByRole('button', { name: /^(Pay|Place order)/ })
  .first()
  .click()
let placeMs: number | null = null
try {
  await p.waitForURL(/thank-you|\/pay\/|\/checkout\/pay/, { timeout: 30_000 })
  placeMs = Date.now() - tp
} catch {}
const result = {
  checkoutPageMs: pageMs,
  quoteMs,
  placeOrderMs: placeMs,
  finalUrl: p.url().replace(base, '').split('?')[0],
  paymentOptions: labels.map((l) => l.split('\n')[0]),
  payment: chosen,
  errors,
  alert: placeMs === null ? (await p.locator('[role=alert]').allInnerTexts()).join(' | ') : '',
}
console.log(JSON.stringify(result, null, 2))
writeFileSync('perf/results/checkout-flow.json', JSON.stringify(result, null, 2))
await b.close()
