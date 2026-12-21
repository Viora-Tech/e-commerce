import type { ApiClient } from '@commerce/api/client'
import { typedPaise } from './rupees'

type ProductInput = Parameters<ApiClient['products']['save']>[0]

/** The server's own limit on a product's name. */
export const TITLE_MAX = 200

export type NewProductProblem = 'title' | 'price'

/**
 * What "Add product" sends: a draft with one variant. An empty price is allowed (the product shows
 * "No price yet" and cannot be sold); something that is not an amount is not.
 */
export function newProduct(
  title: string,
  price: string,
): { input: ProductInput } | { problem: NewProductProblem } {
  const name = title.trim()
  if (!name) return { problem: 'title' }
  const pricePaise = typedPaise(price)
  if (pricePaise === undefined) return { problem: 'price' }
  return {
    input: {
      title: name,
      status: 'draft',
      options: [],
      variants: [{ optionValues: [], pricePaise }],
    },
  }
}
