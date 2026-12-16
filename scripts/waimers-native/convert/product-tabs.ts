/**
 * Product tabs (`sections/product-tabs.liquid`): Accessories to tick, the description and the
 * reviews, in one joined bar between two lines; on a phone, rows that open.
 *
 * What goes with what is written in the theme's code (`snippets/product-add-ons.liquid`); here it
 * is the Accessories block's own rules.
 */
import type { Ctx, LiquidBlock, LiquidProps, Node } from './kit'

const text = (v: unknown) => (typeof v === 'string' ? v.trim() : '')
const rule = (collection: string, words: string, more: Record<string, string> = {}) => ({
  collection,
  titleHas: '',
  titleNot: '',
  alsoFrom: '',
  words,
  ...more,
})

const RULES = [
  rule('mice', 'dongle/receiver, magic ice, supergrip, mousepad', {
    titleHas: 'x2 v3, x2h v3, xlite v4, x3 gaming, x2a v3',
    titleNot: 'crazylight, es ',
    alsoFrom: 'mousepads',
  }),
  rule('mice', 'magic ice, silver fox, supergrip, mousepad', { alsoFrom: 'mousepads' }),
  rule('keyboard', 'cable, wrist, switch'),
  rule('glass-mousepads', 'silver fox, dot skates, supergrip, sleeve', { titleHas: 'glass' }),
  rule('mousepads', 'silver fox, dot skates, supergrip, sleeve', { titleHas: 'glass' }),
  rule('glass-mousepads', 'magic ice, supergrip, sleeve'),
  rule('mousepads', 'magic ice, supergrip, sleeve'),
]

type Tab = LiquidBlock & { blocks?: LiquidBlock[] }

function inTab({ n }: Ctx, block: LiquidBlock): Node | null {
  if (block.type === '_product-add-ons')
    return n('KitAddOns', {
      heading: text(block.settings.heading),
      collection: 'accessories',
      rules: RULES,
      never: '4k dongle\nwraith sleeve | pulsar',
      limit: 4,
    })
  if (block.type === '_product-description') return n('KitProductWriteUp')
  if (block.type.includes('review_widget')) return n('KitProductReviews')
  return null
}

export function productTabs(p: LiquidProps, ctx: Ctx): Node {
  const tabs = ((p.blocks ?? []) as Tab[]).map((tab) =>
    ctx.n(
      'KitTab',
      { label: text(tab.settings.label) },
      (tab.blocks ?? []).map((b) => inTab(ctx, b)).filter((b): b is Node => b !== null),
    ),
  )
  return ctx.n(
    'KitSection',
    { direction: 'column', contentWidth: 'wide', paddingTop: 0, paddingBottom: 48 },
    [ctx.n('KitTabs', { alignment: 'left', look: 'ruled', rows: true, gap: 32 }, tabs)],
  )
}
