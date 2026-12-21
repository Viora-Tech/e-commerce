/** SOURCE OF TRUTH: the shop's saved packages
 * WHAT:  List (with how many products use each), add, edit, duplicate, make main and delete one
 *        package in `store.shipping.boxPresets`.
 * WHY:   Every change locks the store row, reads it again and writes back only `boxPresets`, so two
 *        people saving at once both keep their change, and encrypted courier logins and the rest of
 *        the shipping settings go back exactly as they were read.
 * WHERE: `shipping.packages.*` (api routers/shipping-packages.ts), Settings › Shipping & delivery ›
 *        Packages. `store.updateShipping` never writes packages.
 */
import { type StoreTx, store, variant } from '@commerce/db'
import { and, eq, isNotNull, isNull } from 'drizzle-orm'
import { z } from 'zod'
import { noteProductEvent, noteProductsChanged } from '../catalog/changes'
import { CommerceError } from '../errors'
import { type BoxPreset, BoxPresetSchema, parseShippingSettings } from './settings'

/** How many packages a shop may save. Reading never checks it (`ShippingSettingsSchema`). */
const PACKAGES_MAX = 100

const NAME_MAX = 60
/** An envelope is flat: its height is always this. */
const FLAT_CM = 1

export const PackageWriteSchema = BoxPresetSchema.omit({ id: true, isDefault: true }).extend({
  name: z.string().trim().min(1).max(NAME_MAX),
  /** Make it the main package. False on the main one changes nothing: another must take over. */
  main: z.boolean().default(false),
})
export type PackageWrite = z.infer<typeof PackageWriteSchema>

export type SavedPackage = BoxPreset & {
  isMain: boolean
  /** Products with a live variant in it; the main one also counts those in a package since removed. */
  products: number
}

const notFound = (storeId: string) =>
  new CommerceError('NOT_FOUND', 'That package is no longer there. Refresh the page.', { storeId })

/** The main package: the marked one, else the first. */
const mainOf = (boxes: BoxPreset[]) => boxes.find((b) => b.isDefault) ?? boxes[0]

const fields = ({ main: _main, ...data }: PackageWrite) => ({
  ...data,
  ...(data.kind === 'envelope' ? { heightCm: FLAT_CM } : {}),
})

const markMain = (boxes: BoxPreset[], id: string) =>
  boxes.map((b) => ({ ...b, isDefault: b.id === id }))

/**
 * Lock the store row, hand its packages to `change`, and write back what it returns. Refuses when
 * the stored list cannot be read: writing then would replace it with an almost empty one.
 */
async function changePackages<T>(
  tx: StoreTx,
  storeId: string,
  change: (boxes: BoxPreset[]) => { boxes: BoxPreset[]; result: T },
): Promise<T> {
  const [s] = await tx
    .select({ shipping: store.shipping })
    .from(store)
    .where(eq(store.id, storeId))
    .for('update')
  const raw = (s?.shipping ?? {}) as Record<string, unknown>
  const read = z.array(BoxPresetSchema).safeParse(raw.boxPresets ?? [])
  if (!read.success) {
    throw new CommerceError('packages_unreadable', 'Your saved packages could not be read.', {
      storeId,
    })
  }
  const { boxes, result } = change(read.data)
  await tx
    .update(store)
    .set({ shipping: { ...raw, boxPresets: boxes } })
    .where(eq(store.id, storeId))
  return result
}

function checkRoom(boxes: BoxPreset[], storeId: string) {
  if (boxes.length < PACKAGES_MAX) return
  throw new CommerceError(
    'packages_full',
    `All ${PACKAGES_MAX} packages are used. Delete one you no longer need to add another.`,
    { storeId },
  )
}

/** Every saved package, the main one first, with how many products use it. */
export async function listPackages(tx: StoreTx, storeId: string) {
  const [s] = await tx.select({ shipping: store.shipping }).from(store).where(eq(store.id, storeId))
  const boxes = parseShippingSettings(s?.shipping).boxPresets
  const main = mainOf(boxes)
  const used = await tx
    .selectDistinct({ box: variant.boxPresetId, productId: variant.productId })
    .from(variant)
    .where(
      and(eq(variant.storeId, storeId), isNotNull(variant.boxPresetId), isNull(variant.archivedAt)),
    )
  const productsIn = new Map(boxes.map((b) => [b.id, new Set<string>()]))
  for (const row of used) {
    const box = productsIn.get(row.box as string) ?? (main && productsIn.get(main.id))
    box?.add(row.productId)
  }
  const packages: SavedPackage[] = boxes.map((b) => ({
    ...b,
    isMain: b.id === main?.id,
    products: productsIn.get(b.id)?.size ?? 0,
  }))
  return {
    packages: [...packages.filter((p) => p.isMain), ...packages.filter((p) => !p.isMain)],
    limit: PACKAGES_MAX,
  }
}

/** Add a package at the end. The first one is always the main one. */
export function createPackage(tx: StoreTx, storeId: string, input: PackageWrite) {
  return changePackages(tx, storeId, (boxes) => {
    checkRoom(boxes, storeId)
    const added: BoxPreset = {
      ...fields(input),
      id: crypto.randomUUID(),
      isDefault: boxes.length === 0,
    }
    const next = [...boxes, added]
    return { boxes: input.main ? markMain(next, added.id) : next, result: added }
  })
}

export function updatePackage(tx: StoreTx, storeId: string, id: string, input: PackageWrite) {
  return changePackages(tx, storeId, (boxes) => {
    const before = boxes.find((b) => b.id === id)
    if (!before) throw notFound(storeId)
    const after = { ...before, ...fields(input) }
    const next = boxes.map((b) => (b.id === id ? after : b))
    return { boxes: input.main ? markMain(next, id) : next, result: { before, after } }
  })
}

/** "Name copy", or "Name copy 2" when that is taken, cut to the longest name allowed. */
function copyName(name: string, boxes: BoxPreset[]): string {
  const taken = new Set(boxes.map((b) => b.name))
  for (let n = 1; ; n += 1) {
    const end = n === 1 ? ' copy' : ` copy ${n}`
    const next = `${name.slice(0, NAME_MAX - end.length).trimEnd()}${end}`
    if (!taken.has(next)) return next
  }
}

/** A copy right after the original, never the main one. */
export function duplicatePackage(tx: StoreTx, storeId: string, id: string) {
  return changePackages(tx, storeId, (boxes) => {
    const at = boxes.findIndex((b) => b.id === id)
    const from = boxes[at]
    if (!from) throw notFound(storeId)
    checkRoom(boxes, storeId)
    const copy: BoxPreset = {
      ...from,
      id: crypto.randomUUID(),
      name: copyName(from.name, boxes),
      isDefault: false,
    }
    // With no package marked, the first is main: a copy after it never takes that place.
    return { boxes: [...boxes.slice(0, at + 1), copy, ...boxes.slice(at + 1)], result: copy }
  })
}

export function makeMainPackage(tx: StoreTx, storeId: string, id: string) {
  return changePackages(tx, storeId, (boxes) => {
    const next = boxes.find((b) => b.id === id)
    if (!next) throw notFound(storeId)
    return { boxes: markMain(boxes, id), result: { before: mainOf(boxes), after: next } }
  })
}

/**
 * Delete a package. Every variant in it, archived ones too, moves to `moveTo` (the main package
 * when left out) in the same transaction, so none is left pointing at a package that is gone.
 */
export async function deletePackage(
  tx: StoreTx,
  storeId: string,
  id: string,
  moveTo?: string | undefined,
) {
  const { removed, target } = await changePackages(tx, storeId, (boxes) => {
    const gone = boxes.find((b) => b.id === id)
    const main = mainOf(boxes)
    if (!gone || !main) throw notFound(storeId)
    if (gone.id === main.id) {
      throw new CommerceError(
        'main_package',
        'This is your main package. Make another one main, then delete it.',
        { storeId },
      )
    }
    const next = boxes.filter((b) => b.id !== id)
    const to = next.find((b) => b.id === (moveTo ?? main.id))
    if (!to) throw notFound(storeId)
    return { boxes: next, result: { removed: gone, target: to } }
  })
  const moved = await tx
    .update(variant)
    .set({ boxPresetId: target.id, updatedAt: new Date() })
    .where(and(eq(variant.storeId, storeId), eq(variant.boxPresetId, id)))
    .returning({ productId: variant.productId })
  const productIds = [...new Set(moved.map((v) => v.productId))]
  await noteProductsChanged(tx, productIds, storeId)
  await noteProductEvent(tx, storeId, 'product.updated', productIds)
  return { removed, target, products: productIds.length }
}
