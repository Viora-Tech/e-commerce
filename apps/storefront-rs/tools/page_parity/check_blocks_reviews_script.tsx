/**
 * Browser check of the Rust Reviews block's script (`src/pages/render/blocks/product_reviews_script.js`)
 * against React's `ReviewsWidget` in jsdom: both start from the same server HTML
 * (`testdata/product_below_reviews.json`), React hydrated, the script run over a copy, and the
 * same clicks go to each (chips, "Show more", helpful votes that work and fail, the form: no star,
 * a star, a photo upload, sending, the thank-you screen, a second opening). After every step the
 * two `#reviews` must hold the same HTML (React's `<!-- -->` text separators aside). The script's
 * data is built here as `product_reviews::script_data` builds it (the cards' HTML is React's
 * own `ReviewCard`, which the Rust test proves equal).
 *
 * Run a copy next to the generator's (`gen_blocks_reviews.tsx`), with `jsdom` added to the
 * tsconfig `paths` (an installed checkout's apps/admin/node_modules/jsdom):
 *
 *   sed -e 's#../../../../packages/blocks/src/#./src/#' <this file> > <dir>/check.tsx
 *   cd <dir> && bun --no-env-file check.tsx <testdata json> <product_reviews_script.js>
 */
import { readFileSync } from 'node:fs'
import { JSDOM } from 'jsdom'

const [casesFile, scriptFile] = process.argv.slice(2)
if (!casesFile || !scriptFile) throw new Error('usage: check.tsx <cases.json> <script.js>')

const dom = new JSDOM('<!doctype html><html><body></body></html>', { url: 'https://shop.test/products/x' })
const g = globalThis as Record<string, unknown>
for (const k of ['window', 'document', 'navigator', 'Element', 'HTMLElement', 'HTMLInputElement', 'Node', 'Event', 'MouseEvent', 'FormData', 'File', 'Blob', 'HTMLDialogElement', 'MutationObserver', 'getComputedStyle', 'requestAnimationFrame', 'cancelAnimationFrame']) {
  try {
    g[k] = (dom.window as unknown as Record<string, unknown>)[k]
  } catch {}
}
g.IS_REACT_ACT_ENVIRONMENT = true
const proto = dom.window.HTMLDialogElement.prototype as unknown as Record<string, unknown>
proto.showModal = function (this: Element) {
  this.setAttribute('open', '')
}
proto.close = function (this: Element) {
  this.removeAttribute('open')
}

const { createElement } = await import('react')
const { act } = await import('react')
const { hydrateRoot } = await import('react-dom/client')
const { renderToString } = await import('react-dom/server')
const KitProductReviews = (await import('../../../../packages/blocks/src/components/blocks-kit/product-page/kit-product-reviews')).default
const ReviewCard = (await import('../../../../packages/blocks/src/components/reviews/review-card')).default
const Icon = (await import('../../../../packages/blocks/src/components/icon')).default

type Json = Record<string, any>
const cases = JSON.parse(readFileSync(casesFile, 'utf8')) as { name: string; widget: Json; html: string }[]
const script = readFileSync(scriptFile, 'utf8')

// One answer per call, the same for both sides.
let answers: Json[] = []
// `hold`: the answer waits for the next step (to see "Adding photo..." and "Sending...").
const held: (() => void)[] = []
g.fetch = async (url: string) => {
  const next = answers.shift() ?? { status: 500, body: null }
  if (next.hold) await new Promise<void>((r) => held.push(r))
  return { ok: next.status === 200, json: async () => next.body, url } as unknown as Response
}
g.createImageBitmap = async () => {
  throw new Error('no decoder')
}
dom.window.HTMLFormElement.prototype.requestSubmit = function (this: HTMLFormElement) {
  this.dispatchEvent(new dom.window.Event('submit', { bubbles: true, cancelable: true }))
}

/** The HTML with every element's attributes in name order (React sets a new img's `src` last). */
const norm = (root: Element) => {
  const copy = root.cloneNode(true) as Element
  for (const el of [copy, ...copy.querySelectorAll('*')]) {
    const attrs = [...el.attributes].map((x) => [x.name, x.value] as const).sort(([x], [y]) => (x < y ? -1 : 1))
    for (const [k] of attrs) el.removeAttribute(k)
    for (const [k, v] of attrs) el.setAttribute(k, v)
  }
  return copy.innerHTML.replaceAll('<!-- -->', '')
}
const tick = () => new Promise((r) => setTimeout(r, 0))

const dataOf = (w: Json) => {
  const withPhotos = w.reviews.filter((r: Json) => r.photos.length > 0).length
  return {
    productId: w.productId,
    write: w.write,
    chips: ['all', ...(w.showPhotos && withPhotos > 0 ? ['photos'] : []), 'five', 'four', 'low'],
    cards: w.reviews.map((r: Json) => ({
      id: r.id,
      rating: r.rating,
      photos: r.photos.length > 0,
      helpful: r.helpful,
      html: renderToString(createElement(ReviewCard, { review: r as never, storeName: w.storeName, showPhotos: w.showPhotos })),
    })),
    close: renderToString(createElement(Icon, { name: 'close', size: 12 })),
  }
}

type Step = { name: string; answers?: Json[]; act: (root: Element) => void }

/** The button with this text, if the widget has one (no chips without reviews). */
const button = (root: Element, label: string) =>
  [...root.querySelectorAll('button')].find((b) => b.textContent?.trim() === label) as HTMLButtonElement | undefined
const helpful = (root: Element, n: number) => root.querySelectorAll('article footer button')[n] as HTMLButtonElement

const steps: Step[] = [
  { name: '5 star chip', act: (r) => button(r, '5★')?.click() },
  { name: '4 star chip', act: (r) => button(r, '4★')?.click() },
  { name: 'all chip', act: (r) => button(r, 'All')?.click() },
  { name: 'vote ok', answers: [{ status: 200, body: { ok: true, count: 42 } }], act: (r) => helpful(r, 0)?.click() },
  { name: 'vote fails', answers: [{ status: 500, body: null }], act: (r) => helpful(r, 1)?.click() },
  { name: 'low chip keeps none', act: (r) => button(r, '3★ and below')?.click() },
  { name: 'back to all', act: (r) => button(r, 'All')?.click() },
  { name: 'show more', act: (r) => [...r.querySelectorAll('button')].find((b) => b.textContent === 'Show more reviews')?.click() },
  { name: 'show more again', act: (r) => [...r.querySelectorAll('button')].find((b) => b.textContent === 'Show more reviews')?.click() },
  { name: 'photos chip', act: (r) => [...r.querySelectorAll('button')].find((b) => b.textContent?.startsWith('With photos'))?.click() },
  { name: 'open form', act: (r) => [...r.querySelectorAll('button')].find((b) => b.textContent === 'Write a review')?.click() },
  { name: 'send without stars', act: (r) => (r.querySelector('form') as HTMLFormElement | null)?.requestSubmit() },
  { name: 'pick 4 stars', act: (r) => (r.querySelectorAll('form input[type="radio"]')[3] as HTMLInputElement | undefined)?.click() },
  {
    name: 'photo upload',
    answers: [{ status: 200, body: { ok: true, token: 't1', url: 'https://cdn.test/t1.jpg' } }, { status: 400, body: { ok: false } }],
    act: (r) => {
      const input = r.querySelector('form input[type="file"]') as HTMLInputElement | null
      if (!input) return
      const files = [new dom.window.File(['a'], 'a.jpg', { type: 'image/jpeg' }), new dom.window.File(['b'], 'b.png', { type: 'image/png' })]
      Object.defineProperty(input, 'files', { configurable: true, get: () => files })
      input.dispatchEvent(new dom.window.Event('change', { bubbles: true }))
    },
  },
  {
    name: 'photo uploading',
    answers: [{ status: 200, body: { ok: true, token: 't2', url: 'https://cdn.test/t2.jpg' }, hold: true }],
    act: (r) => {
      const input = r.querySelector('form input[type="file"]') as HTMLInputElement | null
      if (!input) return
      const files = [new dom.window.File(['c'], 'c.webp', { type: 'image/webp' })]
      Object.defineProperty(input, 'files', { configurable: true, get: () => files })
      input.dispatchEvent(new dom.window.Event('change', { bubbles: true }))
    },
  },
  { name: 'photo uploaded', act: () => {} },
  { name: 'remove photo', act: (r) => (r.querySelector('form button[aria-label="Remove photo"]') as HTMLButtonElement | null)?.click() },
  { name: 'send refused', answers: [{ status: 400, body: { ok: false, error: 'already' } }], act: (r) => (r.querySelector('form') as HTMLFormElement | null)?.requestSubmit() },
  { name: 'sending', answers: [{ status: 200, body: { ok: true, status: 'pending' }, hold: true }], act: (r) => (r.querySelector('form') as HTMLFormElement | null)?.requestSubmit() },
  { name: 'sent, held for a look', act: () => {} },
  { name: 'done closes (held)', act: (r) => [...r.querySelectorAll('button')].find((b) => b.textContent === 'Done')?.click() },
  { name: 'open after done', act: (r) => [...r.querySelectorAll('button')].find((b) => b.textContent === 'Write a review')?.click() },
  { name: 'pick 5 stars', act: (r) => (r.querySelectorAll('form input[type="radio"]')[4] as HTMLInputElement | undefined)?.click() },
  { name: 'send held', answers: [{ status: 200, body: { ok: true, status: 'pending' } }], act: (r) => (r.querySelector('form') as HTMLFormElement | null)?.requestSubmit() },
  { name: 'done closes', act: (r) => [...r.querySelectorAll('button')].find((b) => b.textContent === 'Done')?.click() },
  { name: 'open again is fresh', act: (r) => [...r.querySelectorAll('button')].find((b) => b.textContent === 'Write a review')?.click() },
  { name: 'close', act: (r) => (r.querySelector('header button[aria-label="Close"]') as HTMLButtonElement | null)?.click() },
]

let failed = 0
for (const c of cases) {
  // React: the server HTML, hydrated.
  document.body.innerHTML = `<div id="a">${c.html}</div><div id="b">${c.html}</div>`
  const a = document.getElementById('a') as HTMLElement
  const b = document.getElementById('b') as HTMLElement
  await act(async () => {
    hydrateRoot(a, createElement(KitProductReviews, { reviews: c.widget as never, text: null }))
  })
  // Rust: the same HTML with the page script; React's root is set aside meanwhile (the script
  // binds every `#reviews`).
  a.firstElementChild?.setAttribute('id', 'reviews-react')
  new dom.window.Function(script.replace('__DATA__', JSON.stringify(dataOf(c.widget))))()
  a.firstElementChild?.setAttribute('id', 'reviews')
  const compare = (step: string) => {
    const want = norm(a)
    const got = norm(b)
    if (want !== got) {
      failed++
      let at = 0
      while (at < got.length && got[at] === want[at]) at++
      console.log(`DIFF ${c.name} / ${step}\n rust:  ${got.slice(Math.max(0, at - 80), at + 160)}\n react: ${want.slice(Math.max(0, at - 80), at + 160)}`)
      return false
    }
    return true
  }
  if (!compare('start')) continue
  const heldA: (() => void)[] = []
  const heldB: (() => void)[] = []
  for (const s of steps) {
    answers = [...(s.answers ?? [])]
    await act(async () => {
      for (const r of heldA.splice(0)) r()
      s.act(a)
      for (let i = 0; i < 5; i++) await tick()
    })
    heldA.push(...held.splice(0))
    answers = [...(s.answers ?? [])]
    for (const r of heldB.splice(0)) r()
    s.act(b)
    for (let i = 0; i < 5; i++) await tick()
    heldB.push(...held.splice(0))
    if (!compare(s.name)) break
  }
}
console.log(failed ? `${failed} failed` : `all ${cases.length} cases match after ${steps.length} steps`)
process.exit(failed ? 1 : 0)
