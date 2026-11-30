import {
  CatalogCreateSchema,
  CatalogError,
  CatalogIdSchema,
  CatalogMembershipSchema,
  CatalogPriceCsvSchema,
  CatalogPriceExportSchema,
  CatalogProductPricesSchema,
  CatalogUpdateSchema,
  catalogPriceExport,
  catalogProductPrices,
  createCatalog,
  deleteCatalog,
  getCatalog,
  listCatalogs,
  matchCatalogPriceCsv,
  permissions,
  setCatalogProducts,
  updateCatalog,
} from '@commerce/core'
import type { StoreTx } from '@commerce/db'
import { ORPCError } from '@orpc/server'
import { can } from '../procedures'

type Ctx = { scope: { storeId: string }; tx: StoreTx }
const ctxOf = (context: Ctx) => ({ storeId: context.scope.storeId, tx: context.tx })

/** A refused catalog change as its HTTP error, keeping the words the admin shows. */
async function catalogErrors<T>(fn: () => Promise<T>): Promise<T> {
  try {
    return await fn()
  } catch (err) {
    if (err instanceof CatalogError) {
      throw new ORPCError(err.code === 'CATALOG_NOT_FOUND' ? 'NOT_FOUND' : 'BAD_REQUEST', {
        message: err.message,
      })
    }
    throw err
  }
}

const read = () => can(permissions.SETTINGS_READ)
const manage = () => can(permissions.SETTINGS_MANAGE)

/** Markets › Catalogs: which products each market sells and at what prices. */
export const catalogsRouter = {
  /** Every catalog with its product count, price change and markets. */
  list: read().handler(({ context }) => listCatalogs(ctxOf(context))),

  /** One catalog with its chosen products, collections and fixed prices. */
  get: read()
    .input(CatalogIdSchema)
    .handler(({ context, input }) => catalogErrors(() => getCatalog(ctxOf(context), input.id))),

  /** One page of the products a catalog includes or leaves out, with their variants' prices. */
  productPrices: read()
    .input(CatalogProductPricesSchema)
    .handler(({ context, input }) =>
      catalogErrors(() => catalogProductPrices(ctxOf(context), input)),
    ),

  /** Every live variant with whether the catalog sells it and its fixed prices, for Export. */
  exportPrices: read()
    .input(CatalogPriceExportSchema)
    .handler(({ context, input }) =>
      catalogErrors(() => catalogPriceExport(ctxOf(context), input.id)),
    ),

  /** Reads a catalog price CSV and matches its rows to variants; writes nothing. */
  matchPriceCsv: read()
    .input(CatalogPriceCsvSchema)
    .handler(({ context, input }) =>
      catalogErrors(() => matchCatalogPriceCsv(ctxOf(context), input)),
    ),

  /** Include products in a catalog or exclude them, from its product table. */
  setProducts: manage()
    .input(CatalogMembershipSchema)
    .handler(({ context, input }) =>
      catalogErrors(() => setCatalogProducts(ctxOf(context), input)),
    ),

  /** Add a catalog: its products, price change and the markets that sell from it. */
  create: manage()
    .input(CatalogCreateSchema)
    .handler(({ context, input }) => catalogErrors(() => createCatalog(ctxOf(context), input))),

  /** Change a catalog; only the parts sent are replaced. */
  update: manage()
    .input(CatalogUpdateSchema)
    .handler(({ context, input }) => catalogErrors(() => updateCatalog(ctxOf(context), input))),

  /** Delete a catalog; its markets sell every product at their own prices again. */
  delete: manage()
    .input(CatalogIdSchema)
    .handler(async ({ context, input }) => {
      await catalogErrors(() => deleteCatalog(ctxOf(context), input.id))
      return { ok: true as const }
    }),
}
