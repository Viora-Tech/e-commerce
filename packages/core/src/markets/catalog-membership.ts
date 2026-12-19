/** SOURCE OF TRUTH: setCatalogProducts, CatalogMembershipSchema
 * WHAT:  Markets › Catalogs › one catalog's product table, Shopify's "Include in catalog" and
 *        "Exclude from catalog" on the products ticked (one or a page at a time).
 * WHY:   Shopify edits what a catalog sells from its product table; picking products in a
 *        separate card was the only way here. Excluding from a catalog that sells every product
 *        turns "Automatically include new products" off, as Shopify does: the catalog then names
 *        every other product.
 * WHERE: `catalogs.setProducts` (api), the catalog page's Products table.
 */
import {
  catalog,
  catalogCollection,
  catalogProduct,
  collectionProduct,
  newIdSql,
  product,
} from '@commerce/db'
import { and, eq, inArray, sql } from 'drizzle-orm'
import { z } from 'zod'
import type { StoreContext } from '../context'
import { CatalogError, type CatalogView, getCatalog } from './catalogs'

export const CatalogMembershipSchema = z.object({
  id: z.uuid(),
  productIds: z.array(z.uuid()).min(1).max(250),
  /** True includes them in the catalog; false excludes them. */
  included: z.boolean(),
})
export type CatalogMembershipInput = z.input<typeof CatalogMembershipSchema>

/** Include or exclude products; returns the catalog as saved. */
export async function setCatalogProducts(
  ctx: StoreContext,
  raw: CatalogMembershipInput,
): Promise<CatalogView> {
  const input = CatalogMembershipSchema.parse(raw)
  const { tx, storeId } = ctx
  const ids = [...new Set(input.productIds)]
  const [row] = await tx
    .select({ scope: catalog.scope })
    .from(catalog)
    .where(eq(catalog.id, input.id))
  if (!row) throw new CatalogError('CATALOG_NOT_FOUND', 'Catalog not found', storeId)
  const known = await tx.select({ id: product.id }).from(product).where(inArray(product.id, ids))
  if (known.length !== ids.length) {
    throw new CatalogError(
      'CATALOG_INVALID',
      'One of the chosen products no longer exists',
      storeId,
    )
  }

  if (input.included) {
    // A catalog of every product already sells them.
    if (row.scope === 'chosen') {
      await tx
        .insert(catalogProduct)
        .values(ids.map((productId) => ({ storeId, catalogId: input.id, productId })))
        .onConflictDoNothing()
    }
    return getCatalog(ctx, input.id)
  }

  if (row.scope === 'all') {
    // Every product but these, by name; new products are no longer added by themselves.
    await tx.delete(catalogProduct).where(eq(catalogProduct.catalogId, input.id))
    await tx.delete(catalogCollection).where(eq(catalogCollection.catalogId, input.id))
    await tx.execute(sql`
      insert into ${catalogProduct} (id, store_id, catalog_id, product_id)
      select ${newIdSql}, ${storeId}::uuid, ${input.id}::uuid, p.id
        from ${product} p
       where p.is_system_test = false and p.id not in (${sql.join(
         ids.map((id) => sql`${id}::uuid`),
         sql`, `,
       )})`)
    await tx.update(catalog).set({ scope: 'chosen' }).where(eq(catalog.id, input.id))
    return getCatalog(ctx, input.id)
  }

  // A product a chosen collection brings stays in: say which, rather than half-excluding it.
  const viaCollection = await tx
    .select({ title: product.title })
    .from(catalogCollection)
    .innerJoin(
      collectionProduct,
      eq(collectionProduct.collectionId, catalogCollection.collectionId),
    )
    .innerJoin(product, eq(product.id, collectionProduct.productId))
    .where(and(eq(catalogCollection.catalogId, input.id), inArray(product.id, ids)))
    .limit(1)
  if (viaCollection[0]) {
    throw new CatalogError(
      'CATALOG_INVALID',
      `${viaCollection[0].title} is in this catalog through a collection. Remove the collection under Products to exclude it.`,
      storeId,
    )
  }
  await tx
    .delete(catalogProduct)
    .where(and(eq(catalogProduct.catalogId, input.id), inArray(catalogProduct.productId, ids)))
  return getCatalog(ctx, input.id)
}
