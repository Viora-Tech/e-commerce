/** SOURCE OF TRUTH: the Add/Edit package form's values — WHAT: what is typed, read into the package the API saves, with what is wrong per field / WHY: the popup, its courier-weight panel and the tests share one reading */
import type { PackageKind } from '@commerce/core'
import type { PackageDimensionsCm } from '@commerce/core/parcel'
import { parseRupees } from '@commerce/money'
import type { api } from '@/lib/api-client'

export type SavedPackage = Awaited<
  ReturnType<typeof api.shipping.packages.list>
>['packages'][number]

export type PackageFormValues = {
  kind: PackageKind
  name: string
  length: string
  width: string
  height: string
  weight: string
  /** Rupees as typed; empty is "no cost set". */
  cost: string
  main: boolean
}

export type PackageFormError = 'name' | 'length' | 'width' | 'height' | 'weight' | 'cost'

/** An envelope is flat: the server keeps its height at 1 cm too. */
const FLAT_CM = '1'
const NAME_MAX = 60
const SIDE_MAX = 200
const WEIGHT_MAX = 50_000
const COST_MAX_PAISE = 10_000_00

/** The form of a saved package, or an empty one. */
export function packageForm(saved: SavedPackage | null, first: boolean): PackageFormValues {
  if (!saved) {
    return {
      kind: 'box',
      name: '',
      length: '',
      width: '',
      height: '',
      weight: '',
      cost: '',
      main: first,
    }
  }
  return {
    kind: saved.kind,
    name: saved.name,
    length: String(saved.lengthCm),
    width: String(saved.widthCm),
    height: saved.kind === 'envelope' ? '' : String(saved.heightCm),
    weight: String(saved.weightGrams),
    cost: saved.costPaise == null ? '' : String(saved.costPaise / 100),
    main: saved.isMain,
  }
}

/** The height shown and saved: typed, or the envelope's fixed one. */
export const heightText = (form: PackageFormValues) =>
  form.kind === 'envelope' ? FLAT_CM : form.height

const numberOf = (text: string): number =>
  /^\d+(\.\d+)?$/.test(text.trim()) ? Number(text) : Number.NaN

const sideOf = (text: string): number | null => {
  const side = numberOf(text)
  return side >= 1 && side <= SIDE_MAX ? side : null
}

/** The size typed so far; null while a side is missing or cannot be right. */
export function packageDims(form: PackageFormValues): PackageDimensionsCm | null {
  const lengthCm = sideOf(form.length)
  const widthCm = sideOf(form.width)
  const heightCm = sideOf(heightText(form))
  if (lengthCm === null || widthCm === null || heightCm === null) return null
  return { lengthCm, widthCm, heightCm }
}

/** What to save, or the fields that are wrong in the order they are shown. */
export function readPackageForm(form: PackageFormValues) {
  const name = form.name.trim()
  const weightGrams = numberOf(form.weight)
  const costPaise = form.cost.trim() ? parseRupees(form.cost) : null
  const dims = packageDims(form)
  const errors: PackageFormError[] = []
  if (!name || name.length > NAME_MAX) errors.push('name')
  if (sideOf(form.length) === null) errors.push('length')
  if (sideOf(form.width) === null) errors.push('width')
  if (sideOf(heightText(form)) === null) errors.push('height')
  if (!Number.isInteger(weightGrams) || weightGrams < 1 || weightGrams > WEIGHT_MAX) {
    errors.push('weight')
  }
  if (form.cost.trim() && (costPaise === null || costPaise > COST_MAX_PAISE)) errors.push('cost')
  if (errors.length > 0 || !dims) return { errors, data: null }
  return {
    errors,
    data: { kind: form.kind, name, ...dims, weightGrams, costPaise, main: form.main },
  }
}
