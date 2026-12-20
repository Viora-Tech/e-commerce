import { media, order, orderLine, productMedia, variant } from '@commerce/db'
import { sql } from 'drizzle-orm'

/** The picture of an order's first line (its variant's own, else the product's first), for list rows. */
export const firstLineImageSql = sql<string | null>`(
        select coalesce(vm.url, (
          select m.url from ${productMedia} pm join ${media} m on m.id = pm.media_id
          where pm.product_id = v.product_id order by pm.position limit 1))
        from ${orderLine} ol
        join ${variant} v on v.id = ol.variant_id
        left join ${media} vm on vm.id = v.media_id
        where ol.order_id = ${order.id} order by ol.id limit 1)`
