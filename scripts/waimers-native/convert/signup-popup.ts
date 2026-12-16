/**
 * Signup popup (`sections/signup-popup.liquid`): its look, words, the pages it may show on and
 * what opens it. Its other wording for a product that is not out yet (`drop_*`) has no place in
 * the native section.
 */
import type { Ctx, LiquidProps, Node } from './kit'

const text = (v: unknown) => (typeof v === 'string' ? v.trim() : '')
const list = (v: unknown) => (Array.isArray(v) ? v.map(text).filter(Boolean) : [])
const num = (v: unknown, fallback: number) => (typeof v === 'number' ? v : fallback)

export function signupPopup(p: LiquidProps, { n, t }: Ctx): Node {
  const where = text(p.where)
  if (where !== 'all' && where !== 'collections')
    throw new Error(`convert: a Signup popup shown on "${where}" is not built`)
  const image = p.image as { url?: string; alt?: string } | undefined
  return n('SignupPopup', {
    style: text(p.style) || 'corner',
    image: image?.url ? image : { url: '', alt: '' },
    figureProduct: text(p.figure_product),
    feedProducts: list(p.feed_products).map((handle) => ({ handle })),
    where,
    collections: list(p.collections).join(', '),
    trigger: text(p.trigger) || 'engaged',
    delay: num(p.delay, 20),
    delayMobile: num(p.delay_mobile, 30),
    scroll: num(p.scroll, 50),
    repeatDays: num(p.repeat_days, 14),
    kicker: text(p.kicker),
    heading: text(p.heading),
    text: text(p.text),
    placeholder: t('newsletter.email_placeholder'),
    buttonLabel: text(p.button_label),
    finePrint: text(p.fine_print),
    successHeading: text(p.success_heading),
    successText: text(p.success_text),
    discountCode: text(p.discount_code),
  })
}
