#!/usr/bin/env bun
/**
 * Side-by-side screenshots of Waimers' live theme and the "Waimers native (draft)" theme on the
 * LOCAL storefront, with a pixel diff per page and viewport, so a converted section can be held
 * to the live look. The draft is shown through a signed theme-preview token (the same grant the
 * admin's Preview button makes); nothing is written anywhere but the output folder.
 *
 *   bun run --env-file=.env scripts/waimers-native/shot-diff.ts \
 *     [--paths /,/pages/about] [--out <dir>] [--origin http://localhost:3100] \
 *     [--live-sel <css>] [--draft-sel <css>] [--theme <draft theme id>] \
 *     [--live-theme <theme id>] [--only desktop|phone] [--keep-fixed] [--motion] \
 *     [--no-media] [--dark]
 *
 * The live side is the local copy of the theme live on www.waimers.in ("Live copy (Zero Drift)",
 * made by import-live.ts): as published when it is the store's live theme,
 * else through its own preview token (locally another theme may be published).
 * `--live-sel` / `--draft-sel` shoot one element instead of the whole page (a section: the
 * imported theme's `#shopify-section-…` box on the live side, the native section's
 * `[data-block-id="…"]` on the draft side). Prints the share of pixels that differ; writes
 * `<page>-<viewport>-live.png`, `-draft.png` and `-diff.png` (differences in red).
 */
import { mkdirSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { loadEnv, settingsSecret } from '@commerce/config'
import { signThemePreviewToken } from '@commerce/core'
import { createDb, store, theme } from '@commerce/db'
import { eq } from 'drizzle-orm'
import { type Browser, chromium, type Page } from 'playwright'

const DRAFT_NAME = 'Waimers native (draft)'
const LIVE_NAME = 'Live copy (Zero Drift)'
const VIEWPORTS = [
  { name: 'desktop', width: 1440, height: 900 },
  { name: 'phone', width: 390, height: 844 },
] as const

function arg(name: string, fallback: string): string {
  const at = process.argv.indexOf(`--${name}`)
  return at > -1 ? (process.argv[at + 1] ?? fallback) : fallback
}

/** Stills a page for a fair picture: no motion, videos on their first frame, no carets. */
const STILL_CSS = `*,*::before,*::after{animation:none!important;transition:none!important;caret-color:transparent!important}`

async function still(page: Page) {
  await page.addStyleTag({ content: STILL_CSS })
  await page.evaluate(async (keepFixed) => {
    // The preview bar (draft side only) and, unless asked, everything pinned to the window:
    // popups, chat and rewards launchers, the phone dock. They differ by timing, not by look.
    document.querySelector('a[href*="theme-preview=exit"]')?.parentElement?.remove()
    if (!keepFixed) {
      for (const el of Array.from(document.querySelectorAll<HTMLElement>('body *'))) {
        if (getComputedStyle(el).position === 'fixed')
          el.style.setProperty('display', 'none', 'important')
      }
    }
    for (const v of Array.from(document.querySelectorAll('video'))) {
      v.pause()
      v.currentTime = 0
    }
    // Lazy images below the fold: scroll through once so they load, then back to the top.
    const step = window.innerHeight
    for (let y = 0; y < document.body.scrollHeight; y += step) {
      window.scrollTo(0, y)
      await new Promise((r) => setTimeout(r, 60))
    }
    window.scrollTo(0, 0)
  }, process.argv.includes('--keep-fixed'))
  await page.waitForTimeout(400)
}

/**
 * `--no-media`: pictures and videos keep their space but are not drawn, for a fair figure when
 * only one side has its files on this machine. What is left is layout, words and colours.
 */
const NO_MEDIA_CSS = `img,video,picture,canvas,iframe{visibility:hidden!important}`

async function shoot(page: Page, url: string, selector: string | null): Promise<Buffer> {
  await page.goto(url, { waitUntil: 'networkidle', timeout: 90_000 })
  await still(page)
  if (process.argv.includes('--no-media')) await page.addStyleTag({ content: NO_MEDIA_CSS })
  if (selector) {
    const el = page.locator(selector).first()
    // The sticky header slides over a section scrolled into view, at a different spot each side;
    // a picture missing on this machine would compare its alt text. Both keep their space.
    await el.evaluate((target) => {
      for (const n of Array.from(document.querySelectorAll<HTMLElement>('body *'))) {
        const stuck = getComputedStyle(n).position === 'sticky' && !n.contains(target)
        const missing = n instanceof HTMLImageElement && n.complete && n.naturalWidth === 0
        if ((stuck && !target.contains(n)) || missing) n.style.setProperty('visibility', 'hidden')
      }
    })
    return el.screenshot({ animations: 'disabled' })
  }
  return page.screenshot({ fullPage: true, animations: 'disabled' })
}

/** Pixel diff in a blank page's canvas (no image library needed): share differing, diff PNG. */
async function diff(browser: Browser, a: Buffer, b: Buffer) {
  const page = await browser.newPage()
  const result = await page.evaluate(
    async ([one, two]) => {
      const load = (src: string) =>
        new Promise<HTMLImageElement>((resolve, reject) => {
          const img = new Image()
          img.onload = () => resolve(img)
          img.onerror = reject
          img.src = src
        })
      const [x, y] = await Promise.all([load(one), load(two)])
      const w = Math.max(x.width, y.width)
      const h = Math.max(x.height, y.height)
      const read = (img: HTMLImageElement) => {
        const c = document.createElement('canvas')
        c.width = w
        c.height = h
        const ctx = c.getContext('2d')
        if (!ctx) throw new Error('no canvas')
        ctx.drawImage(img, 0, 0)
        return ctx.getImageData(0, 0, w, h)
      }
      const p = read(x)
      const q = read(y)
      const out = new ImageData(w, h)
      let bad = 0
      for (let i = 0; i < p.data.length; i += 4) {
        const d =
          Math.abs((p.data[i] ?? 0) - (q.data[i] ?? 0)) +
          Math.abs((p.data[i + 1] ?? 0) - (q.data[i + 1] ?? 0)) +
          Math.abs((p.data[i + 2] ?? 0) - (q.data[i + 2] ?? 0))
        if (d > 48) {
          bad++
          out.data.set([255, 0, 0, 255], i)
        } else {
          const g = ((p.data[i] ?? 0) + (p.data[i + 1] ?? 0) + (p.data[i + 2] ?? 0)) / 3
          out.data.set([g, g, g, 80], i)
        }
      }
      const c = document.createElement('canvas')
      c.width = w
      c.height = h
      c.getContext('2d')?.putImageData(out, 0, 0)
      return {
        share: bad / (w * h),
        size: [x.width, x.height, y.width, y.height],
        png: c.toDataURL('image/png'),
      }
    },
    [
      `data:image/png;base64,${a.toString('base64')}`,
      `data:image/png;base64,${b.toString('base64')}`,
    ] as const,
  )
  await page.close()
  return result
}

/** The store, the draft theme and the theme to hold it to (`published`: no preview token needed). */
async function themeIds() {
  const env = loadEnv(process.env)
  const db = createDb(env.DATABASE_URL_OWNER)
  const [s] = await db.select({ id: store.id }).from(store).where(eq(store.slug, 'waimers'))
  if (!s) throw new Error('shot-diff: no waimers store')
  const themes = await db
    .select({ id: theme.id, name: theme.name, role: theme.role })
    .from(theme)
    .where(eq(theme.storeId, s.id))
  const draft = arg('theme', '') || themes.find((t) => t.name === DRAFT_NAME)?.id
  if (!draft) throw new Error('shot-diff: run seed-draft.ts --apply first')
  const liveId = arg('live-theme', '')
  const live = themes.find((t) => (liveId ? t.id === liveId : t.name === LIVE_NAME))
  if (!live) throw new Error(`shot-diff: no theme "${liveId || LIVE_NAME}"`)
  return { storeId: s.id, draft, live: live.id, published: live.role === 'main' }
}

async function main() {
  const origin = arg('origin', 'http://localhost:3100')
  const paths = arg('paths', '/').split(',')
  const out = arg('out', join(tmpdir(), 'waimers-shots'))
  const liveSel = arg('live-sel', '') || null
  const draftSel = arg('draft-sel', '') || null
  mkdirSync(out, { recursive: true })
  const ids = await themeIds()
  const preview = (themeId: string) =>
    signThemePreviewToken({ secret: settingsSecret(), storeId: ids.storeId, themeId })
  const token = preview(ids.draft)
  const only = arg('only', '')

  const browser = await chromium.launch()
  for (const vp of VIEWPORTS.filter((v) => !only || v.name === only)) {
    const ctx = await browser.newContext({
      viewport: { width: vp.width, height: vp.height },
      deviceScaleFactor: 1,
      // `--motion`: as a visitor with motion on sees it, every animation held at its start.
      // `--dark`: a visitor whose device is dark. The live theme is dark for everyone; a theme that
      // follows the device is only held to the same colours this way.
      colorScheme: process.argv.includes('--dark') ? 'dark' : 'light',
      reducedMotion: process.argv.includes('--motion') ? 'no-preference' : 'reduce',
    })
    // An answered cookie banner, so neither side draws it over the page.
    await ctx.addCookies([
      { name: 'wc_consent', value: `a1m1.v9.t${Math.floor(Date.now() / 1000)}`, url: origin },
    ])
    const page = await ctx.newPage()
    for (const path of paths) {
      const name = `${path.replace(/[^a-z0-9]+/gi, '-').replace(/^-|-$/g, '') || 'home'}-${vp.name}`
      const sep = path.includes('?') ? '&' : '?'
      // The draft visit keeps its preview in a cookie: drop it, so the live side is the live theme.
      await ctx.clearCookies({ name: 'wc_theme_preview' })
      const livePath = ids.published ? path : `${path}${sep}theme-preview=${preview(ids.live)}`
      const live = await shoot(page, `${origin}${livePath}`, liveSel)
      await ctx.clearCookies({ name: 'wc_theme_preview' })
      const draft = await shoot(page, `${origin}${path}${sep}theme-preview=${token}`, draftSel)
      const d = await diff(browser, live, draft)
      writeFileSync(join(out, `${name}-live.png`), live)
      writeFileSync(join(out, `${name}-draft.png`), draft)
      writeFileSync(join(out, `${name}-diff.png`), Buffer.from(d.png.split(',')[1] ?? '', 'base64'))
      const pct = (d.share * 100).toFixed(2)
      console.log(
        `${name}: ${pct}% of pixels differ (live ${d.size[0]}x${d.size[1]}, draft ${d.size[2]}x${d.size[3]})`,
      )
    }
    await ctx.close()
  }
  await browser.close()
  console.log(`shot-diff: pictures in ${out}`)
  process.exit(0)
}

main().catch((err) => {
  console.error(err)
  process.exit(1)
})
