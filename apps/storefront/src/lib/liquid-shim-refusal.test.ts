// @vitest-environment jsdom
/** SOURCE OF TRUTH: a refused add to cart on an imported theme — WHAT: the reason shows by the form the shopper pressed when the theme has no place for it (its script then posts the form for real), and after a plain form post sends the page back / WHY: product cards and sticky bars have no error line, so the page reloaded and said nothing */
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { liquidShim } from './liquid-shim'

const REASON = 'This item has just sold out.'
const native = vi.fn()
const answer = vi.fn()
type Shimmed = Window & {
  __commerceShim?: boolean | undefined
  __commerceBootTheme?: () => Promise<void>
}
const win = window as Shimmed
const shown = () => document.querySelector('[data-commerce-cart-refusal]')
const refuse = () =>
  answer.mockResolvedValue(
    new Response(JSON.stringify({ status: 422, message: REASON, description: REASON }), {
      status: 422,
    }),
  )

beforeEach(() => {
  vi.resetAllMocks()
  HTMLFormElement.prototype.submit = native
  win.__commerceShim = undefined
  window.fetch = answer
  document.body.innerHTML =
    '<main><form id="other" action="/theme-actions/cart-add"><input name="id" value="11"></form><form id="card" action="/theme-actions/cart-add"><input name="id" value="22"><button>Add</button></form><form id="search" action="/search"></form></main>'
  new Function('window', 'location', liquidShim({ askConsent: false }))(win, window.location)
})
const form = (id: string) => document.getElementById(id) as HTMLFormElement

describe('a refused add to cart', () => {
  it('shows the reason in the form, announced, instead of posting it again', async () => {
    refuse()
    const res = await window.fetch('/cart/add.js', { method: 'POST', body: new FormData() })
    // The theme's script still reads the answer itself.
    expect((await res.json()).description).toBe(REASON)
    form('card').submit()
    expect(native).not.toHaveBeenCalled()
    expect(form('card').contains(shown())).toBe(true)
    expect(shown()?.getAttribute('role')).toBe('alert')
    expect(shown()?.textContent).toBe(REASON)
    // The next try starts clean.
    answer.mockReturnValue(new Promise(() => undefined))
    void window.fetch('/cart/add.js', { method: 'POST', body: new FormData() })
    expect(shown()).toBeNull()
  })

  it('leaves every other form, and a form posted after a lost connection, alone', async () => {
    refuse()
    await window.fetch('/cart/add.js', { method: 'POST', body: new FormData() })
    form('search').submit()
    expect(native).toHaveBeenCalledTimes(1)
    answer.mockRejectedValue(new TypeError('offline'))
    await window.fetch('/cart/add.js', { method: 'POST', body: new FormData() }).catch(() => null)
    form('card').submit()
    expect(native).toHaveBeenCalledTimes(2)
  })

  it('shows the reason once after a plain form post came back', async () => {
    // biome-ignore lint/suspicious/noDocumentCookie: the shim reads the plain cookie the route set
    document.cookie = `wc_cart_refused=${encodeURIComponent(`22|${REASON}`)}; path=/`
    await win.__commerceBootTheme?.()
    expect(form('card').contains(shown())).toBe(true)
    expect(shown()?.textContent).toBe(REASON)
    expect(document.cookie).not.toContain('wc_cart_refused')
  })

  it('still says it when the page came back without that form (sold out now)', async () => {
    // biome-ignore lint/suspicious/noDocumentCookie: the shim reads the plain cookie the route set
    document.cookie = `wc_cart_refused=${encodeURIComponent(`99|${REASON}`)}; path=/`
    await win.__commerceBootTheme?.()
    expect(shown()?.parentElement).toBe(document.body)
    expect(shown()?.textContent).toBe(REASON)
  })
})
