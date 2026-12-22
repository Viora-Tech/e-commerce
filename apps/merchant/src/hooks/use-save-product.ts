import { useRef, useState } from 'react'
import { api } from '@/lib/api'
import { isQueued, isUnsure } from '@/lib/api-error'
import { errorMessage } from '@/lib/auth-api'
import type { Settled } from '@/lib/product-draft'
import { type ProductChanges, priceRows, productPatch, type StockReason } from '@/lib/product-edit'
import { refreshProducts } from './use-products'

type SaveInput = {
  productId: string
  changes: ProductChanges
  reason: StockReason
  locationId: string | null
}

export type SaveResult = {
  settled: Settled
  /** Some of it waits for a member who can approve it. */
  queued: boolean
  /** The stock of this variant got no answer: it may be changed already. */
  unsureStock: string | null
  /** Stopped here: the server's words, or null for no answer. */
  failed: { message: string | null } | null
}

class Refused extends Error {}

/**
 * Saves the product page: the prices that moved (all of them or none), then the name and the switch, then each
 * stock change as its own logged adjustment. It stops at the first refusal; what was saved before
 * it stays saved and is said so.
 */
export function useSaveProduct() {
  const [busy, setBusy] = useState(false)
  const sending = useRef(false)

  const save = async (input: SaveInput): Promise<SaveResult | null> => {
    if (sending.current) return null
    sending.current = true
    setBusy(true)
    const { changes, productId, reason, locationId } = input
    const result: SaveResult = {
      settled: {
        title: changes.title === null,
        live: changes.live === null,
        prices: changes.prices.length === 0,
        stock: [],
      },
      queued: false,
      unsureStock: null,
      failed: null,
    }
    const step = async (run: () => Promise<unknown>) => {
      try {
        await run()
      } catch (err) {
        if (!isQueued(err)) throw err
        result.queued = true
      }
    }
    try {
      if (changes.prices.length > 0) {
        await step(async () => {
          const out = await api.products.bulkEdit({ rows: priceRows(changes.prices) })
          if (!out.ok) throw new Refused(out.errors[0]?.message ?? '')
        })
        result.settled.prices = true
      }
      // The name and the switch are one patch of the product, so they land together.
      const patch = productPatch(productId, changes)
      if (patch) {
        await step(() => api.products.update(patch))
        result.settled.title = true
        result.settled.live = true
      }
      for (const { variantId, delta } of locationId ? changes.stock : []) {
        try {
          await step(() =>
            api.inventory.edit({
              variantId,
              locationId: locationId as string,
              mode: 'adjust',
              value: delta,
              reason,
            }),
          )
        } catch (err) {
          if (isUnsure(err)) {
            result.unsureStock = variantId
            result.settled.stock.push(variantId)
          }
          throw err
        }
        result.settled.stock.push(variantId)
      }
    } catch (err) {
      result.failed = { message: err instanceof Refused ? err.message : errorMessage(err) }
    }
    try {
      await refreshProducts()
    } finally {
      sending.current = false
      setBusy(false)
    }
    return result
  }

  return { save, busy }
}
