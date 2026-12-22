import { describe, expect, it } from 'vitest'
import { compactThemeHtml } from './liquid-compact'
import { TOUCH_SIZES, touchSizedHoverImage } from './liquid-hover-image'

const SRCSET = 'a-w320.webp 320w, a-w640.webp 640w, a-w1280.webp 1280w'

describe('touchSizedHoverImage', () => {
  it("sends touch screens to a card hover picture's smallest width", () => {
    const tag = `<img class="product-card__image product-card__image--hover" src="a-w640.webp" srcset="${SRCSET}" sizes="(min-width: 990px) 25vw, 50vw" loading="lazy">`
    expect(touchSizedHoverImage(tag)).toContain(
      `sizes="${TOUCH_SIZES}(min-width: 990px) 25vw, 50vw"`,
    )
    expect(touchSizedHoverImage(tag).replace(TOUCH_SIZES, '')).toBe(tag)
  })

  it('matches secondary pictures too, and runs inside compactThemeHtml', () => {
    const html = compactThemeHtml(
      `<div>\n  <img class="media media--secondary" srcset="${SRCSET}" sizes="50vw">\n</div>`,
    )
    expect(html).toContain(`sizes="${TOUCH_SIZES}50vw"`)
  })

  it('leaves the main picture, no-srcset, x-described and auto-sized pictures alone', () => {
    for (const tag of [
      `<img class="product-card__image--primary" srcset="${SRCSET}" sizes="50vw">`,
      `<img class="card-hover" src="a.webp" sizes="50vw">`,
      `<img class="card-hover" srcset="a.webp 1x, b.webp 2x" sizes="50vw">`,
      `<img class="card-hover" srcset="${SRCSET}" sizes="auto, 50vw">`,
      `<img class="card-hover" srcset="${SRCSET}">`,
      `<img class="shopify-hovercard" srcset="${SRCSET}" sizes="50vw">`,
      `<div class="card--hover"></div>`,
    ])
      expect(touchSizedHoverImage(tag)).toBe(tag)
  })

  it('does not add the touch sizes twice', () => {
    const tag = `<img class="x--hover" srcset="${SRCSET}" sizes="50vw">`
    const once = touchSizedHoverImage(tag)
    expect(touchSizedHoverImage(once)).toBe(once)
  })
})
