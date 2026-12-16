/**
 * Tabbed products (`sections/tabbed-products.liquid`): a heading that rolls to the picked tab's
 * name, outlined tabs on one line, and per tab a grid of product cards over a "View all" button.
 *
 * Sizes from `section-tabbed-products.css`: heading 24 px over the tabs, tabs 32 px over the
 * grid, grid gaps 24 (rows) and 16 (columns), the button 40 px below.
 */
import { button, type Ctx, type LiquidProps, type Node, px, scheme, space, title } from './kit'
import { productCard } from './product-card'

const text = (v: unknown) => (typeof v === 'string' ? v.trim() : '')
/** A tab without its own label shows its collection's name; the handle reads the same here. */
const nameOf = (handle: string) => handle.replace(/-/g, ' ').replace(/^./, (c) => c.toUpperCase())

const tab = (ctx: Ctx, p: LiquidProps, s: Record<string, unknown>, first: boolean): Node | null => {
  const handle = text(s.collection)
  if (!handle) return null
  const columns = px(p.columns, 4)
  return ctx.n('KitTab', { label: text(s.label) || nameOf(handle), gap: 40 }, [
    ctx.n(
      'BlocksProductGrid',
      {
        collectionHandle: handle,
        limit: columns * px(p.rows, 2),
        columns,
        phoneColumns: '1',
        gap: 16,
        rowGap: 24,
        evenRows: true,
      },
      [productCard(ctx, { hideBrand: !first })],
    ),
    ctx.n('BlocksGroup', { direction: 'column', align: 'center', mobileWidth: 'fill' }, [
      button(ctx, 'quiet', {
        label: ctx.t('sections.tabbed_products.view_all') || 'View all',
        href: `/collections/${handle}`,
      }),
    ]),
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
      gap: 24,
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
          look: 'outline',
          gap: 32,
          enter: true,
        },
        tabs,
      ),
    ],
  )
}
