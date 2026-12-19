import type { SwapVariant } from '@commerce/core'

/** One button of one option (size L, colour Navy) while choosing what to swap to. */
export type SwapButton = {
  value: string
  picked: boolean
  /** The customer has exactly this one, with the other options as picked. */
  current: boolean
  /** None of it left, with the other options as picked. */
  gone: boolean
}

const same = (a: string[], b: string[]) => a.every((v, i) => v === b[i])

/** The variant made of the picked values, if the product has it. */
export const pickedVariant = (variants: SwapVariant[], picked: string[]): SwapVariant | null =>
  variants.find((v) => same(v.values, picked)) ?? null

/** A new item can be asked for: it exists, is in stock and is not the one the customer has. */
export const canSwapTo = (v: SwapVariant | null, gone: ReadonlySet<string>): v is SwapVariant =>
  v !== null && !v.current && !v.soldOut && !gone.has(v.variantId)

/** The buttons of option `index`, judged with the other options as picked. */
export function swapButtons(
  variants: SwapVariant[],
  picked: string[],
  index: number,
  gone: ReadonlySet<string>,
): SwapButton[] {
  const values = [...new Set(variants.map((v) => v.values[index] ?? ''))].filter(Boolean)
  return values.map((value) => {
    const v = pickedVariant(
      variants,
      picked.map((p, i) => (i === index ? value : p)),
    )
    const current = v?.current === true
    return {
      value,
      picked: picked[index] === value && !current,
      current,
      gone: !current && !canSwapTo(v, gone),
    }
  })
}
