/** SOURCE OF TRUTH: the `shipping.packages.*` procedures — WHAT: the shop's saved packages, one change per call / WHY: Settings › Shipping & delivery › Packages saves one package at a time, so a page opened earlier can never write old packages back */
import {
  type BoxPreset,
  CommerceError,
  createPackage,
  deletePackage,
  duplicatePackage,
  listPackages,
  makeMainPackage,
  PackageWriteSchema,
  permissions,
  updatePackage,
} from '@commerce/core'
import { ORPCError } from '@orpc/server'
import { z } from 'zod'
import { can } from '../procedures'

const packageId = z.string().min(1).max(60)

/** Core's refusals as the API's: gone is NOT_FOUND, the rest say why. */
function refuse(err: unknown): never {
  if (err instanceof CommerceError) {
    throw new ORPCError(err.code === 'NOT_FOUND' ? 'NOT_FOUND' : 'BAD_REQUEST', {
      message: err.message,
    })
  }
  throw err
}

/** What Settings → Activity log compares: the package without its id. */
function said(box: BoxPreset): Record<string, unknown> {
  const { id: _id, isDefault: _main, ...rest } = box
  return rest
}

export const packageProcedures = {
  /**
   * Every saved package, the main one first: size in cm, packing weight in grams, cost in paise,
   * how many products use it (`products`), and `limit`, the most a shop may save. The main one
   * also ships every product with no package.
   */
  list: can(permissions.SETTINGS_READ).handler(({ context }) =>
    listPackages(context.tx, context.scope.storeId),
  ),

  /**
   * Add a package. An envelope's height is always 1 cm. `main: true` makes it the main package;
   * the first one always is.
   */
  create: can(permissions.SETTINGS_MANAGE)
    .input(PackageWriteSchema)
    .handler(async ({ context, input }) => {
      const added = await createPackage(context.tx, context.scope.storeId, input).catch(refuse)
      context.activity.note({
        before: {},
        after: said(added),
        label: added.name,
        resourceId: added.id,
      })
      return added
    }),

  /** Change one package. `main: false` on the main one changes nothing: make another one main. */
  update: can(permissions.SETTINGS_MANAGE)
    .input(z.object({ id: packageId, data: PackageWriteSchema }))
    .handler(async ({ context, input }) => {
      const { before, after } = await updatePackage(
        context.tx,
        context.scope.storeId,
        input.id,
        input.data,
      ).catch(refuse)
      context.activity.note({
        before: said(before),
        after: said(after),
        label: after.name,
        resourceId: after.id,
      })
      return after
    }),

  /** Copy one package under the name "… copy". No product uses the copy yet. */
  duplicate: can(permissions.SETTINGS_MANAGE)
    .input(z.object({ id: packageId }))
    .handler(async ({ context, input }) => {
      const copy = await duplicatePackage(context.tx, context.scope.storeId, input.id).catch(refuse)
      context.activity.note({
        before: {},
        after: said(copy),
        label: copy.name,
        resourceId: copy.id,
      })
      return copy
    }),

  /** Make one package the main one: used for courier bookings and products with no package. */
  makeMain: can(permissions.SETTINGS_MANAGE)
    .input(z.object({ id: packageId }))
    .handler(async ({ context, input }) => {
      const { before, after } = await makeMainPackage(
        context.tx,
        context.scope.storeId,
        input.id,
      ).catch(refuse)
      context.activity.note({
        before: { mainPackage: before?.name },
        after: { mainPackage: after.name },
        label: after.name,
        resourceId: after.id,
      })
      return { id: after.id }
    }),

  /**
   * Delete a package. Products in it move to `moveTo` (the main package when left out). The main
   * package cannot be deleted. Returns how many products moved.
   */
  delete: can(permissions.SETTINGS_MANAGE)
    .input(z.object({ id: packageId, moveTo: packageId.optional() }))
    .handler(async ({ context, input }) => {
      const { removed, target, products } = await deletePackage(
        context.tx,
        context.scope.storeId,
        input.id,
        input.moveTo,
      ).catch(refuse)
      context.activity.note({
        before: { ...said(removed), productsMovedTo: null },
        after: products > 0 ? { productsMovedTo: target.name } : {},
        label: removed.name,
        resourceId: removed.id,
      })
      return { products }
    }),
}
