/** SOURCE OF TRUTH: Cart drawer analytics' top products — WHAT: the products the drawer's adds sold most of in a period (added revenue and orders per product, an add counted once its cart became an order that was not cancelled), for every cart or only some / WHY: Upcart's "Top performing products" card on the Analytics page, from the same events and orders as the rest of the analytics */
import { sql } from 'drizzle-orm'
import type { StoreContext } from '../context'

export type TopProduct = {
  productId: string
  title: string
  orders: number
  revenuePaise: number
}

const TOP = 5

type Row = { product_id: string; title: string; orders: unknown; revenue: unknown }

const n = (v: unknown): number => {
  const x = Number(v ?? 0)
  return Number.isFinite(x) ? x : 0
}

/** The period's best-selling added products, by added revenue. */
export async function cartUpsellTopProducts(
  ctx: StoreContext,
  range: { from: Date; to: Date; cartIds?: readonly string[] | undefined },
): Promise<TopProduct[]> {
  const start = range.from.toISOString()
  const end = range.to.toISOString()
  const ids = range.cartIds?.length ? [...range.cartIds] : null
  const only = ids ? sql`and e.drawer_id::text = any(${`{${ids.join(',')}}`}::text[])` : sql``
  const rows = await ctx.tx.execute<Row>(sql`
    with adds as (
      select e.product_id, e.cart_id, e.variant_id, sum(e.quantity) as qty
      from cart_upsell_event e
      where e.store_id = ${ctx.storeId} and e.kind = 'add' and e.cart_id is not null
        and e.product_id is not null
        and e.created_at >= ${start}::timestamptz and e.created_at < ${end}::timestamptz ${only}
      group by 1, 2, 3
    ), matched as (
      select a.product_id, o.id as order_id,
        least(sum(l.quantity), max(a.qty)) * max(l.unit_price_paise) as revenue
      from adds a
      join "order" o on o.cart_id = a.cart_id and o.store_id = ${ctx.storeId}
        and o.status in ('open', 'completed') and not o.is_test
      join order_line l on l.order_id = o.id and l.variant_id = a.variant_id
      group by a.product_id, o.id, a.variant_id
    )
    select m.product_id::text as product_id, coalesce(p.title, '') as title,
      count(distinct m.order_id) as orders, sum(m.revenue) as revenue
    from matched m left join product p on p.id = m.product_id
    group by 1, 2 order by sum(m.revenue) desc limit ${TOP}`)
  return [...rows].map((r) => ({
    productId: r.product_id,
    title: r.title,
    orders: n(r.orders),
    revenuePaise: n(r.revenue),
  }))
}
