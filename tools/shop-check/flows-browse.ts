/**
 * Browsing steps of the shopper check: home, collection (sort, filter, page 2), search overlay,
 * header menus and footer links. Nothing here writes to the cart.
 */
import type { BrowserContext, Page } from 'playwright'
import {
  dismissOverlays,
  firstVisible,
  go,
  type Options,
  productLinks,
  type RunState,
  sleep,
} from './helpers'
import { fail, skip } from './recorder'

type Facts = Record<string, unknown>

export async function home(page: Page, o: Options, f: Facts) {
  const res = await go(page, `${o.base}/`)
  const status = res?.status() ?? 0
  f.status = status
  f.render = res?.headers()['x-storefront-render'] ?? null
  if (status !== 200) fail(`home answered ${status}`)
  await dismissOverlays(page)
  return `200, render ${f.render ?? 'n/a'}`
}

export async function collection(page: Page, o: Options, st: RunState, f: Facts) {
  const url = `${o.base}${o.collection}`
  const res = await go(page, url)
  const status = res?.status() ?? 0
  f.status = status
  f.render = res?.headers()['x-storefront-render'] ?? null
  if (status !== 200) fail(`${o.collection} answered ${status}`)
  await dismissOverlays(page)
  const first = await productLinks(page)
  f.cards = first.length
  if (!first.length) fail('no product cards on the page')
  st.inStock = await inStockPaths(page)
  f.inStock = st.inStock.length
  const problems: string[] = []
  const notes: string[] = [`${first.length} cards`, `render ${f.render ?? 'n/a'}`]

  // Sort: the "price, low to high" choice must change the order.
  try {
    const sorted = await applySort(page)
    const after = await productLinks(page)
    f.sortUrl = page.url()
    if (!/sort_by=/.test(page.url())) problems.push('sort did not change the URL')
    else if (after.length > 1 && after.join() === first.join())
      problems.push('sort kept the same order')
    else notes.push(`sort ok (${sorted})`)
  } catch (err) {
    problems.push(`sort: ${(err as Error).message}`)
  }

  // Filter + Apply must change the results.
  try {
    await go(page, url)
    await dismissOverlays(page)
    const picked = await applyFilter(page)
    const after = await productLinks(page)
    f.filterUrl = page.url()
    if (!/filter\./.test(page.url())) problems.push('Apply did not put the filter in the URL')
    else if (after.join() === first.join())
      problems.push(`filter "${picked}" did not change the results`)
    else notes.push(`filter ok (${picked}: ${after.length} cards)`)
  } catch (err) {
    problems.push(`filter: ${(err as Error).message}`)
  }

  // Page 2.
  try {
    await go(page, url)
    const next = await firstVisible(page, ['a[href*="page=2"]', 'a[rel="next"]'])
    if (!next) notes.push('no page 2 link (one page only)')
    else {
      await Promise.all([
        page.waitForURL(/page=2/, { timeout: 15_000 }),
        next.click({ timeout: 5000 }),
      ])
      await page.waitForLoadState('domcontentloaded')
      await sleep(800)
      const two = await productLinks(page)
      f.page2Cards = two.length
      if (!two.length) problems.push('page 2 shows no cards')
      else if (two.join() === first.join()) problems.push('page 2 shows the same cards as page 1')
      else notes.push(`page 2 ok (${two.length} cards)`)
    }
  } catch (err) {
    problems.push(`page 2: ${(err as Error).message.split('\n')[0]}`)
  }

  if (problems.length) fail(problems.join('; '))
  return notes.join(', ')
}

async function applySort(page: Page) {
  let link = await firstVisible(page, ['a[href*="sort_by=price-ascending"]'])
  if (!link) {
    const opener = await firstVisible(page, [
      'button:has-text("Sort")',
      'summary:has-text("Sort")',
      '[aria-label*="sort" i]',
      'button:has-text("Featured")',
    ])
    if (opener) {
      await opener.click({ timeout: 5000 })
      await sleep(500)
      link = await firstVisible(page, ['a[href*="sort_by=price-ascending"]'])
    }
  }
  if (link) {
    await Promise.all([
      page.waitForURL(/sort_by=/, { timeout: 15_000 }),
      link.click({ timeout: 5000 }),
    ])
    await page.waitForLoadState('domcontentloaded')
    await sleep(800)
    return 'menu'
  }
  const select = await firstVisible(page, ['select[name="sort_by"]'])
  if (select) {
    await Promise.all([
      page.waitForURL(/sort_by=/, { timeout: 15_000 }),
      select.selectOption({ value: 'price-ascending' }),
    ])
    await sleep(800)
    return 'select'
  }
  if ((await page.locator('a[href*="sort_by=price-ascending"]').count()) === 0)
    throw new Error('no sort control found')
  throw new Error('sort control is on the page but never visible')
}

async function applyFilter(page: Page) {
  const box = 'form input[type="checkbox"][name^="filter."]'
  let input = await firstVisible(page, [
    'form input[type="checkbox"][name="filter.v.availability"][value="1"]',
    box,
  ])
  if (!input) {
    const opener = await firstVisible(page, [
      'button:has-text("Filter")',
      'summary:has-text("Filter")',
      '[aria-label*="filter" i]',
    ])
    if (!opener) throw new Error('no filter control visible')
    await opener.click({ timeout: 5000 })
    await sleep(600)
    input = await firstVisible(page, [
      'form input[type="checkbox"][name="filter.v.availability"][value="1"]',
      box,
    ])
    if (!input) {
      // Filter groups may be closed <details>: open the first one.
      const summary = await firstVisible(page, ['form details summary'])
      if (summary) await summary.click({ timeout: 3000 })
      input = await firstVisible(page, [box])
    }
  }
  if (!input) throw new Error('no filter tick box visible')
  const label = `${await input.getAttribute('name')}=${await input.getAttribute('value')}`
  await input.check({ timeout: 5000 })
  const form = input.locator('xpath=ancestor::form[1]')
  const apply = form.locator('button[type="submit"], button:has-text("Apply")')
  const n = await apply.count()
  let clicked = false
  for (let i = 0; i < n && !clicked; i++) {
    if (await apply.nth(i).isVisible()) {
      await Promise.all([
        page.waitForURL(/filter\./, { timeout: 15_000 }),
        apply.nth(i).click({ timeout: 5000 }),
      ])
      clicked = true
    }
  }
  if (!clicked) {
    // Some themes apply on tick; wait for that.
    await page.waitForURL(/filter\./, { timeout: 10_000 }).catch(() => {
      throw new Error('no visible Apply button and the tick did not apply')
    })
  }
  await page.waitForLoadState('domcontentloaded')
  await sleep(800)
  return label
}

/** Product paths whose card has an enabled Add to cart, in page order. */
export async function inStockPaths(page: Page): Promise<string[]> {
  return page.evaluate(() => {
    const out: string[] = []
    const root = document.querySelector('main') ?? document.body
    const buttons = [...root.querySelectorAll<HTMLButtonElement>('button')].filter(
      (b) =>
        !b.disabled &&
        (b.hasAttribute('data-variant-id') || /add to cart/i.test(b.textContent ?? '')),
    )
    for (const b of buttons) {
      let el: HTMLElement | null = b
      let link: HTMLAnchorElement | null = null
      while (el && el !== root && !link) {
        el = el.parentElement
        link = el?.querySelector<HTMLAnchorElement>('a[href*="/products/"]') ?? null
      }
      if (!link) continue
      const path = new URL(link.href, location.href).pathname
      if (!out.includes(path)) out.push(path)
    }
    return out
  })
}

export async function search(page: Page, o: Options, f: Facts) {
  await go(page, `${o.base}/`)
  await dismissOverlays(page)
  const opener = await firstVisible(page, [
    'header button[aria-label="Search" i]',
    'button[aria-label*="search" i]',
    'summary[aria-label*="search" i]',
    'header a[href="/search"]',
    'nav button:has-text("Search")',
    'nav a:has-text("Search")',
    'button:has-text("Search")',
    'a[href="/search"]',
  ])
  let input = await firstVisible(page, ['input[type="search"]', 'input[name="q"]'])
  if (!input) {
    if (!opener) fail('no search button in the header')
    await opener?.click({ timeout: 5000 })
    await sleep(600)
    input = await firstVisible(page, ['input[type="search"]', 'input[name="q"]'])
  }
  if (!input) return fail('the search box did not open')
  await input.fill(o.search)
  const word = new RegExp(o.search, 'i')
  // Some layouts (Waimers' phone tab bar) open the search page instead of an overlay.
  if (/\/search$/.test(new URL(page.url()).pathname)) {
    await Promise.all([page.waitForURL(/[?&]q=/, { timeout: 15_000 }), input.press('Enter')])
    await page.waitForLoadState('domcontentloaded')
    await sleep(800)
    const links = await productLinks(page)
    f.mode = 'search page'
    f.searchPageHits = links.length
    if (!links.length) fail(`search page shows no results for "${o.search}"`)
    return `search page (this layout has no overlay): ${links.length} results for "${o.search}"`
  }
  f.mode = 'overlay'
  const until = Date.now() + 8000
  while (Date.now() < until) {
    const hits = await page.evaluate((w) => {
      const re = new RegExp(w, 'i')
      return [...document.querySelectorAll<HTMLAnchorElement>('a[href*="/products/"]')].filter(
        (a) =>
          a.offsetParent !== null && re.test(a.textContent ?? '') && !a.closest('main section'),
      ).length
    }, o.search)
    if (hits > 0) {
      f.overlayHits = hits
      return `overlay shows ${hits} result link(s) for "${o.search}"`
    }
    await sleep(400)
  }
  await Promise.all([page.waitForURL(/\/search/, { timeout: 15_000 }), input.press('Enter')])
  await page.waitForLoadState('domcontentloaded')
  await sleep(800)
  const links = await productLinks(page)
  f.searchPageHits = links.length
  if (!links.length) fail(`no results for "${o.search}" (overlay or search page)`)
  f.overlayHits = 0
  const named = links.some((l) => word.test(l)) ? '' : `, none named "${o.search}"`
  return fail(
    `overlay showed no results in 8 s; Enter opened the search page with ${links.length} results${named}`,
  )
}

export async function headerMenus(page: Page, o: Options, phone: boolean, f: Facts) {
  await go(page, `${o.base}/`)
  await dismissOverlays(page)
  const selectors = phone
    ? [
        'summary[aria-label*="menu" i]',
        'button[aria-label*="open menu" i]',
        'button[aria-label*="menu" i]',
        'header summary',
      ]
    : [
        'header button[data-menu-link]',
        'header button[aria-expanded]',
        'header summary',
        'header nav button',
      ]
  const trigger = await firstVisible(page, selectors)
  if (!trigger) return fail('no menu button in the header')
  f.trigger = ((await trigger.textContent()) ?? (await trigger.getAttribute('aria-label')) ?? '')
    .trim()
    .slice(0, 40)
  if (!phone) await trigger.hover({ timeout: 5000 }).catch(() => {})
  await trigger.click({ timeout: 5000 })
  await sleep(800)
  const open = await trigger.evaluate((el) => {
    if (el.getAttribute('aria-expanded') === 'true') return 'aria-expanded'
    const details = el.closest('details')
    if (details?.open) return 'details open'
    const panel = [
      ...document.querySelectorAll<HTMLElement>('[data-panel], [role="dialog"], nav[aria-label]'),
    ].find(
      (p) =>
        p.offsetParent !== null && p.getBoundingClientRect().height > 40 && !p.closest('footer'),
    )
    return panel ? 'panel visible' : ''
  })
  await page.keyboard.press('Escape').catch(() => {})
  if (!open) fail(`menu "${f.trigger}" did not open`)
  return `menu "${f.trigger}" opened (${open})`
}

export async function footerLinks(ctx: BrowserContext, page: Page, o: Options, f: Facts) {
  if (!page.url().startsWith(o.base)) await go(page, `${o.base}/`)
  const origin = new URL(o.base).origin
  const links = await page.evaluate((orig) => {
    const out = new Set<string>()
    for (const a of document.querySelectorAll<HTMLAnchorElement>('footer a[href]')) {
      const u = new URL(a.href, location.href)
      if (u.origin !== orig || !/^https?:$/.test(u.protocol)) continue
      u.hash = ''
      out.add(u.toString())
    }
    return [...out]
  }, origin)
  const list = links.slice(0, o.footerLimit)
  f.checked = list.length
  if (!list.length) skip('no same-origin footer links')
  const bad: string[] = []
  for (const url of list) {
    let status = 0
    try {
      let res = await ctx.request.head(url, { maxRedirects: 5, timeout: 20_000 })
      if (res.status() === 405 || res.status() === 501)
        res = await ctx.request.get(url, { maxRedirects: 5, timeout: 20_000 })
      status = res.status()
    } catch (err) {
      status = -1
      bad.push(`${new URL(url).pathname} (${(err as Error).message.split('\n')[0]})`)
      continue
    }
    if (status !== 200) bad.push(`${status} ${new URL(url).pathname}${new URL(url).search}`)
  }
  f.bad = bad
  if (bad.length)
    fail(`${bad.length}/${list.length} footer links not 200: ${bad.slice(0, 6).join(', ')}`)
  return `${list.length} footer links all 200`
}
