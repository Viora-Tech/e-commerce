/**
 * Tabbed products (`sections/tabbed-products.liquid`): a heading that rolls to the picked tab's
 * name, the tabs in one joined bar at its right (under it on a phone), and per tab a grid of
 * product cards, two across on a phone, over a wide "View all" bar.
 */
import { type Ctx, type LiquidProps, type Node, px, scheme, space, title } from './kit'
import { productCard } from './product-card'

const text = (v: unknown) => (typeof v === 'string' ? v.trim() : '')
/** A tab without its own label shows its collection's name; the handle reads the same here. */
const nameOf = (handle: string) => handle.replace(/-/g, ' ').replace(/^./, (c) => c.toUpperCase())

const tab = (ctx: Ctx, p: LiquidProps, s: Record<string, unknown>, first: boolean): Node | null => {
  const handle = text(s.collection)
  if (!handle) return null
  const columns = px(p.columns, 4)
  return ctx.n('KitTab', { label: text(s.label) || nameOf(handle), gap: 32 }, [
    ctx.n(
      'BlocksProductGrid',
      {
        collectionHandle: handle,
        limit: columns * px(p.rows, 2),
        columns,
        phoneColumns: '2',
        gap: 16,
        phoneGap: 8,
      },
      [productCard(ctx, { hideBrand: !first })],
    ),
    ctx.n('BlocksButton', {
      variant: 'bar',
      label: ctx.t('sections.tabbed_products.view_all') || 'View all',
      href: `/collections/${handle}`,
    }),
  ])
}

export function tabbedProducts(p: LiquidProps, ctx: Ctx): Node {
  const heading = text(p.heading)
  const tabs = (p.blocks ?? [])
    .map((b, i) => tab(ctx, p, b.settings, i === 0))
    .filter((x): x is Node => !!x)
  const fixed = p.heading_follows_tab === false
  return ctx.n(
    'KitSection',
    {
      scheme: scheme(p),
      direction: 'column',
      gap: 28,
      contentWidth: 'wide',
      paddingTop: space(p.padding_top, 64),
      paddingBottom: space(p.padding_bottom, 64),
    },
    [
      ...(heading
        ? [
            fixed
              ? title(ctx, heading)
              : ctx.n('KitTabsHeading', { text: heading, look: 'tight', alignment: 'left' }),
          ]
        : []),
      ctx.n(
        'KitTabs',
        {
          // Live keeps every heading and row of tabs at the left, whatever the section says.
          alignment: 'left',
          look: 'joined',
          beside: true,
          gap: 32,
          enter: true,
        },
        tabs,
      ),
    ],
  )
}
