#!/usr/bin/env bun
/**
 * Side-by-side screenshots of Waimers' live theme and the "Waimers native v2" theme on the
 * LOCAL storefront, with a pixel diff per page and viewport, so a converted section can be held
 * to the live look. The draft is shown through a signed theme-preview token (the same grant the
 * admin's Preview button makes); nothing is written anywhere but the output folder.
 *
 *   bun run --env-file=.env scripts/waimers-native/shot-diff.ts \
 *     [--paths /,/pages/about] [--out <dir>] [--origin http://localhost:3100] \
 *     [--live-sel <css>] [--draft-sel <css>] [--theme <draft theme id>] \
 *     [--live-theme <theme id>] [--only desktop|phone] [--keep-fixed] [--motion] \
 *     [--no-media] [--dark] [--light] [--sections [key,key]]
 *
 * The live side is the local copy of the theme live on www.waimers.in ("Live copy (Zero Drift)",
 * made by import-live.ts): as published when it is the store's live theme,
 * else through its own preview token (locally another theme may be published).
 * `--light`: as a shopper who picked the light theme; without it both sides are dark.
 * `--sections`: one figure and picture set for every converted section on the page (or the named
 * ones), from one load of each side.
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
import { COPY_NAME, NATIVE_NAME, STORE_SLUG } from './theme'

/** A converted section's block id, before its Liquid key (convert-home.ts). */
const TWIN = 'KitSection-wm-'

const VIEWPORTS = [
  { name: 'desktop', width: 1440, height: 900 },
  { name: 'phone', width: 390, height: 844 },
] as const

function arg(name: string, fallback: string): string {
  const at = process.argv.indexOf(`--${name}`)
  return at > -1 ? (process.argv[at + 1] ?? fallback) : fallback
}

/** Stills a page for a fair picture: no motion, videos on their first frame, no carets. */
const STILL_CSS = `nextjs-portal{display:none!important}*,*::before,*::after{animation:none!important;transition:none!important;caret-color:transparent!important}`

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

async function open(page: Page, url: string) {
  await page.goto(url, { waitUntil: 'networkidle', timeout: 90_000 })
  await still(page)
  if (process.argv.includes('--no-media')) await page.addStyleTag({ content: NO_MEDIA_CSS })
}

async function shoot(page: Page, selector: string | null): Promise<Buffer> {
  if (selector) {
    const el = page.locator(selector).first()
    // The sticky header slides over a section scrolled into view, at a different spot each side;
    // a picture missing on this machine would compare its alt text. Both keep their space.
    await el.evaluate((target) => {
      for (const n of Array.from(document.querySelectorAll<HTMLElement>('body *'))) {
        const stuck = getComputedStyle(n).position === 'sticky' && !n.contains(target)
        const missing = n instanceof HTMLImageElement && n.complete && n.naturalWidth === 0
        if ((stuck && !target.contains(n)) || missing) {
          if (stuck) n.dataset.shotHid = n.style.visibility
          n.style.setProperty('visibility', 'hidden')
        }
      }
    })
    const shot = await el.screenshot({ animations: 'disabled' })
    // Shown again, or the header would be missing from its own picture later.
    await page.evaluate(() => {
      for (const n of Array.from(document.querySelectorAll<HTMLElement>('[data-shot-hid]'))) {
        n.style.visibility = n.dataset.shotHid ?? ''
        delete n.dataset.shotHid
      }
    })
    return shot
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

/** What `--sections` names; every section when the flag stands alone. */
function wantedSections(): string[] | null {
  const at = process.argv.indexOf('--sections')
  if (at < 0) return null
  const named = process.argv[at + 1]
  return named && !named.startsWith('--') ? named.split(',') : []
}

/** Every converted section on the draft page open now, by its Liquid key. */
const convertedKeys = (page: Page) =>
  page.evaluate(
    (prefix) =>
      Array.from(document.querySelectorAll<HTMLElement>(`[data-block-id^="${prefix}"]`)).map((el) =>
        (el.dataset.blockId ?? '').slice(prefix.length),
      ),
    TWIN,
  )

/** The store, the draft theme and the theme to hold it to (`published`: no preview token needed). */
async function themeIds() {
  const env = loadEnv(process.env)
  const db = createDb(env.DATABASE_URL_OWNER)
  const [s] = await db.select({ id: store.id }).from(store).where(eq(store.slug, STORE_SLUG))
  if (!s) throw new Error('shot-diff: no waimers store')
  const themes = await db
    .select({ id: theme.id, name: theme.name, role: theme.role })
    .from(theme)
    .where(eq(theme.storeId, s.id))
  const draft = arg('theme', '') || themes.find((t) => t.name === NATIVE_NAME)?.id
  if (!draft) throw new Error('shot-diff: run seed-draft.ts --apply first')
  const liveId = arg('live-theme', '')
  const live = themes.find((t) => (liveId ? t.id === liveId : t.name === COPY_NAME))
  if (!live) throw new Error(`shot-diff: no theme "${liveId || COPY_NAME}"`)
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
  const wanted = wantedSections()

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
    if (process.argv.includes('--light'))
      await ctx.addInitScript(() => localStorage.setItem('glide-theme', 'light'))
    const page = await ctx.newPage()
    for (const path of paths) {
      const name = `${path.replace(/[^a-z0-9]+/gi, '-').replace(/^-|-$/g, '') || 'home'}-${vp.name}`
      const sep = path.includes('?') ? '&' : '?'
      // The draft visit keeps its preview in a cookie: drop it, so the live side is the live theme.
      await ctx.clearCookies({ name: 'wc_theme_preview' })
      const livePath = ids.published ? path : `${path}${sep}theme-preview=${preview(ids.live)}`
      const draftPath = `${path}${sep}theme-preview=${token}`
      const report = async (label: string, live: Buffer, draft: Buffer) => {
        const d = await diff(browser, live, draft)
        writeFileSync(join(out, `${label}-live.png`), live)
        writeFileSync(join(out, `${label}-draft.png`), draft)
        writeFileSync(
          join(out, `${label}-diff.png`),
          Buffer.from(d.png.split(',')[1] ?? '', 'base64'),
        )
        const pct = (d.share * 100).toFixed(2)
        console.log(
          `${label}: ${pct}% of pixels differ (live ${d.size[0]}x${d.size[1]}, draft ${d.size[2]}x${d.size[3]})`,
        )
      }
      if (!wanted) {
        await open(page, `${origin}${livePath}`)
        const live = await shoot(page, liveSel)
        await ctx.clearCookies({ name: 'wc_theme_preview' })
        await open(page, `${origin}${draftPath}`)
        await report(name, live, await shoot(page, draftSel))
        continue
      }
      // The draft first: it says which sections there are.
      await open(page, `${origin}${draftPath}`)
      const keys = (await convertedKeys(page)).filter((k) => !wanted.length || wanted.includes(k))
      const drafts = new Map<string, Buffer>()
      for (const k of keys) {
        const twin = `[data-block-id="${TWIN}${k}"]`
        if (await page.locator(twin).first().isVisible()) drafts.set(k, await shoot(page, twin))
      }
      await ctx.clearCookies({ name: 'wc_theme_preview' })
      await open(page, `${origin}${livePath}`)
      for (const k of keys) {
        const box = `[id="shopify-section-${k}"], [id^="shopify-section-"][id$="__${k}"]`
        const draft = drafts.get(k)
        if (!draft || !(await page.locator(box).first().isVisible()))
          console.log(`${name}-${k}: not shown on the ${draft ? 'live' : 'draft'} side`)
        else await report(`${name}-${k}`, await shoot(page, box), draft)
      }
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
