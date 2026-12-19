/** SOURCE OF TRUTH: an imported theme's product form, for quantity breaks — WHAT: find the theme's `/cart/add` form of a product, the variant its picker wrote into it and the place above it; and dress it while a tier is picked (its quantity box hidden, its button and sticky bar saying the tier) / WHY: the theme's markup is not ours and its scripts redraw it, so everything here is looked up again when the page changes and put back when the deal goes */
import type { BreakProduct, BreakSelection } from '@commerce/blocks/quantity-breaks'
import { quantityBreaksContent } from '@commerce/blocks/quantity-breaks'

export type BreakForm = { host: HTMLElement; variantId: string }

const HOST = 'data-commerce-quantity-breaks'
const FORMS = 'form[action*="/cart/add"]'
/** Our themes' forms are React's own; an imported theme's section is inside this. */
const ID_FIELD = '[name="id"], [data-buy-buttons-variant-id]'
const QUANTITY_BOX =
  'quantity-input, .quantity-input, .quantity-selector, .product-form__quantity, .quantity'

/** The variant a form would add, when it is one of this product's. */
function variantIn(form: HTMLFormElement, product: BreakProduct): string | null {
  const field = form.querySelector<HTMLInputElement | HTMLSelectElement>(ID_FIELD)
  if (!field) return null
  const v = product.variants.find((x) => x.numericId === field.value || x.id === field.value)
  return v?.id ?? null
}

/** The submitted form, when it adds this product (its sticky bar's form too). */
export function formOf(target: EventTarget | null, product: BreakProduct) {
  return target instanceof HTMLFormElement && target.matches(FORMS) && variantIn(target, product)
    ? target
    : null
}

const formsOf = (product: BreakProduct) =>
  [...document.querySelectorAll<HTMLFormElement>(FORMS)].filter((f) => variantIn(f, product))

/** The product's main form: the one with a quantity box, else the first in the page's content. */
function mainForm(product: BreakProduct): HTMLFormElement | null {
  const forms = formsOf(product).filter((f) => !f.closest('[hidden], dialog, aside'))
  return forms.find((f) => f.querySelector('[name="quantity"]')) ?? forms[0] ?? null
}

export function findBreakForm(product: BreakProduct): BreakForm | null {
  const form = mainForm(product)
  const variantId = form && variantIn(form, product)
  if (!form || !variantId) return null
  const before = form.previousElementSibling
  if (before instanceof HTMLElement && before.hasAttribute(HOST)) return { host: before, variantId }
  const host = document.createElement('div')
  host.setAttribute(HOST, '')
  form.before(host)
  return { host, variantId }
}

/** Calls `sync` now and whenever the theme may have redrawn its form or picked a variant. */
export function watchThemeForm(sync: () => void): () => void {
  sync()
  // Pickers set the field's value by script (no event) or swap the whole section.
  const observer = new MutationObserver(sync)
  observer.observe(document.body, {
    childList: true,
    subtree: true,
    attributes: true,
    attributeFilter: ['value'],
  })
  document.addEventListener('change', sync, true)
  const timer = window.setInterval(sync, 1000)
  return () => {
    observer.disconnect()
    document.removeEventListener('change', sync, true)
    window.clearInterval(timer)
  }
}

const labelOf = (form: HTMLFormElement) =>
  form.querySelector<HTMLElement>(
    '[data-buy-buttons-label], [type="submit"] .btn__label, [type="submit"] > span',
  )

/**
 * The theme's own buy box while a tier is picked: no quantity box beside it, "Add 2 to cart ·
 * Rs. 4,498" on the button, and the sticky bar naming the tier. Returns how to put it all back.
 */
export function dressTheme(product: BreakProduct, pick: BreakSelection): () => void {
  const undo: (() => void)[] = []
  const say = (el: HTMLElement | null, text: string) => {
    if (!el || el.textContent === text) return
    const was = el.textContent
    el.textContent = text
    undo.push(() => {
      if (el.textContent === text) el.textContent = was
    })
  }
  const dress = () => {
    for (const form of formsOf(product)) {
      const box = form.querySelector('[name="quantity"]')?.closest<HTMLElement>(QUANTITY_BOX)
      if (box && pick.hideStepper && box.style.display !== 'none') {
        box.style.display = 'none'
        undo.push(() => {
          box.style.display = ''
        })
      }
      const bar = form.closest<HTMLElement>('[data-sticky-atc], .sticky-atc')
      if (bar) {
        say(bar.querySelector('[data-sticky-atc-variant]'), pick.summary)
        say(bar.querySelector('[data-sticky-atc-price]'), pick.total)
      } else {
        say(labelOf(form), quantityBreaksContent.add(pick.count, pick.total))
      }
    }
  }
  const stop = watchThemeForm(dress)
  return () => {
    stop()
    for (const back of undo.reverse()) back()
  }
}
