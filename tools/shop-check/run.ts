/**
 * Shopper check: clicks through a Koomerce storefront like a shopper, on a desktop (1440 wide)
 * and a phone (400 wide) window, each in a fresh browser context (own cookies and cart, never a
 * real Chrome profile). Adds its own items, removes them at the end, loads Checkout without
 * typing anything. Prints a PASS/FAIL table, writes report.json and screenshots of failures,
 * exits 1 on any FAIL.
 *
 *   bun --no-env-file tools/shop-check/run.ts --base https://www.waimers.in --store waimers
 *   bun --no-env-file tools/shop-check/run.ts --base http://localhost:3100 --only desktop
 *
 * See README.md for the flags and what each step checks.
 */
import { writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { type Browser, chromium } from 'playwright'
import { collection, footerLinks, headerMenus, home, search } from './flows-browse'
import { cardAdd, cartPage, checkout, cleanup, MESSAGE_SPY, productPage } from './flows-cart'
import type { Options, RunState } from './helpers'
import { Recorder } from './recorder'

/** Per-store defaults; flags win. */
const STORES: Record<string, Partial<Options> & { addedLabel?: RegExp }> = {
  waimers: { collection: '/collections/glass-mousepads', search: 'pulsar', addedLabel: /added/i },
}

const VIEWPORTS = [
  { name: 'desktop', width: 1440, height: 900, phone: false },
  { name: 'phone', width: 400, height: 860, phone: true },
] as const

function parseArgs(argv: string[]) {
  const args: Record<string, string> = {}
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i]
    if (!a.startsWith('--')) continue
    const [k, v] = a.slice(2).split('=', 2)
    if (v !== undefined) args[k] = v
    else if (argv[i + 1] && !argv[i + 1].startsWith('--')) args[k] = argv[++i]
    else args[k] = 'true'
  }
  return args
}

async function launch(headed: boolean): Promise<{ browser: Browser; how: string }> {
  try {
    return { browser: await chromium.launch({ headless: !headed }), how: 'playwright chromium' }
  } catch (err) {
    // Playwright's own browser is not downloaded: use the installed Google Chrome binary, still
    // with a fresh temporary profile.
    console.log(
      `(playwright chromium not available: ${(err as Error).message.split('\n')[0]}; using channel chrome)`,
    )
    return {
      browser: await chromium.launch({ headless: !headed, channel: 'chrome' }),
      how: 'installed Google Chrome',
    }
  }
}

async function main() {
  const args = parseArgs(process.argv.slice(2))
  if (!args.base || args.help) {
    console.log(
      'usage: bun --no-env-file tools/shop-check/run.ts --base <url> [--store waimers] [--collection /collections/x]',
    )
    console.log(
      '       [--product <handle>] [--search <word>] [--only desktop|phone] [--out <dir>] [--headed] [--footer-limit 100]',
    )
    process.exit(args.help ? 0 : 2)
  }
  const store = args.store ?? 'waimers'
  const preset = STORES[store] ?? {}
  const o: Options = {
    base: args.base.replace(/\/$/, ''),
    store,
    collection: args.collection ?? preset.collection ?? '/collections/all',
    product: args.product ?? null,
    search: args.search ?? preset.search ?? 'a',
    addedLabel: args['added-label']
      ? new RegExp(args['added-label'], 'i')
      : (preset.addedLabel ?? /added/i),
    footerLimit: Math.min(100, Number(args['footer-limit'] ?? 100) || 100),
  }
  const stamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19)
  const outDir = args.out ? join(args.out, stamp) : join(tmpdir(), 'shop-check', stamp)
  const rec = new Recorder(o.base, outDir)
  const { browser, how } = await launch(args.headed === 'true')
  console.log(`shop-check ${o.base} (store ${store}) with ${how}; report in ${outDir}\n`)
  const started = new Date().toISOString()

  try {
    for (const vp of VIEWPORTS) {
      if (args.only && args.only !== vp.name) continue
      const ctx = await browser.newContext({
        viewport: { width: vp.width, height: vp.height },
        isMobile: vp.phone,
        hasTouch: vp.phone,
        deviceScaleFactor: vp.phone ? 2 : 1,
        userAgent: vp.phone
          ? 'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0 Mobile Safari/537.36 koomerce-shop-check'
          : 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0 Safari/537.36 koomerce-shop-check',
      })
      await ctx.addInitScript(MESSAGE_SPY)
      const page = await ctx.newPage()
      rec.watch(page)
      const st: RunState = { inStock: [], cardProduct: null, drawerLive: null, added: 0 }
      const v = vp.name
      try {
        await rec.step(v, 'home', '1 Home loads', page, (f) => home(page, o, f), { strict: true })
        await rec.step(v, 'collection', '2 Collection: cards, sort, filter, page 2', page, (f) =>
          collection(page, o, st, f),
        )
        await rec.step(v, 'card-add', '3 Card Add to cart', page, (f) =>
          cardAdd(ctx, page, o, st, vp.phone, f),
        )
        await rec.step(v, 'product', '4 Product page Add to cart', page, (f) =>
          productPage(ctx, page, o, st, f),
        )
        await rec.step(v, 'cart', '5 Cart page +, -, Remove', page, (f) =>
          cartPage(ctx, page, o, f),
        )
        await rec.step(v, 'checkout', '6 Checkout loads (not filled)', page, (f) =>
          checkout(ctx, page, o, f),
        )
        await rec.step(v, 'search', '7 Search overlay', page, (f) => search(page, o, f))
        await rec.step(v, 'menus', '8a Header menus open', page, (f) =>
          headerMenus(page, o, vp.phone, f),
        )
        if (!vp.phone)
          await rec.step(v, 'footer', '8b Footer links answer 200', page, (f) =>
            footerLinks(ctx, page, o, f),
          )
      } finally {
        // Always empty the test cart, whatever failed above.
        await rec.step(v, 'cleanup', '10 Empty the test cart', page, (f) =>
          cleanup(ctx, page, o, st, f),
        )
        await ctx.close()
      }
    }
  } finally {
    await browser.close()
  }

  const results = rec.results
  const failed = results.filter((r) => r.status === 'FAIL')
  const report = {
    base: o.base,
    store,
    started,
    finished: new Date().toISOString(),
    browser: how,
    outDir,
    results,
  }
  writeFileSync(join(outDir, 'report.json'), JSON.stringify(report, null, 2))
  printTable(results)
  console.log(
    `\n${results.length} steps: ${count('PASS')} pass, ${count('WARN')} warn, ${count('SKIP')} skip, ${failed.length} FAIL`,
  )
  console.log(`report: ${join(outDir, 'report.json')}`)
  process.exit(failed.length ? 1 : 0)

  function count(s: string) {
    return results.filter((r) => r.status === s).length
  }
}

function printTable(results: Recorder['results']) {
  const rows = results.map((r) => [
    r.viewport,
    r.name,
    r.status,
    r.reason.length > 150 ? `${r.reason.slice(0, 147)}...` : r.reason,
  ])
  const head = ['Viewport', 'Step', 'Result', 'Reason']
  const widths = [0, 1, 2].map((i) => Math.max(head[i].length, ...rows.map((r) => r[i].length)))
  const line = (c: string[]) =>
    `${c
      .slice(0, 3)
      .map((x, i) => x.padEnd(widths[i]))
      .join(' | ')} | ${c[3]}`
  console.log(`\n${line(head)}`)
  console.log(`${widths.map((w) => '-'.repeat(w)).join('-|-')}-|-------`)
  for (const r of rows) console.log(line(r))
}

main().catch((err) => {
  console.error(err)
  process.exit(2)
})
