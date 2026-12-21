import { useQuery } from '@tanstack/react-query'
import { useRef, useState } from 'react'
import { api } from '@/lib/api'
import { isQueued, isUnsure } from '@/lib/api-error'
import { errorMessage } from '@/lib/auth-api'
import type { StockReason } from '@/lib/product-edit'
import { codeSpellings } from '@/lib/scan-code'
import type { CodeMatch } from '@/lib/types'
import { refreshProducts } from './use-products'

/** The variants under the first way of writing this code that the store knows. */
export async function findCode(code: string): Promise<CodeMatch[]> {
  for (const spelling of codeSpellings(code)) {
    const matches = await api.inventory.findByCode({ code: spelling })
    if (matches.length > 0) return matches
  }
  return []
}

/** The variants whose barcode or SKU is exactly this code, typed or scanned. */
export function useCodeLookup(code: string) {
  return useQuery({
    queryKey: ['inventory', 'code', code],
    queryFn: () => findCode(code),
    enabled: code.length > 0,
    staleTime: 0,
  })
}

/** The pieces whose serial is this code; a code can be a product's and a piece's at once. */
export function useUnitLookup(code: string) {
  return useQuery({
    queryKey: ['serials', 'find', code],
    queryFn: () => api.serials.find({ serial: code }),
    enabled: code.length > 0,
    staleTime: 0,
  })
}

type AddStockInput = {
  variantId: string
  locationId: string
  /** Units to add, never the new total: a sale at the same moment still counts. */
  delta: number
  reason: StockReason
}

export type AddStockResult =
  | { kind: 'done'; total: number }
  | { kind: 'queued' }
  /** The server may have added it already, so it is never sent again by itself. */
  | { kind: 'unsure' }
  | { kind: 'refused'; message: string | null }

/** Adds units through the admin's own stock edit (`inventory.edit`), logged with its reason. */
export function useAddStock() {
  const [busy, setBusy] = useState(false)
  // A second tap in the same frame, before `busy` is drawn, is dropped here.
  const sending = useRef(false)

  const add = async ({ delta, ...at }: AddStockInput): Promise<AddStockResult | null> => {
    if (sending.current) return null
    sending.current = true
    setBusy(true)
    try {
      const total = await api.inventory.edit({ ...at, mode: 'adjust', value: delta })
      await refreshProducts()
      return { kind: 'done', total }
    } catch (err) {
      if (isQueued(err)) return { kind: 'queued' }
      if (!isUnsure(err)) return { kind: 'refused', message: errorMessage(err) }
      await refreshProducts()
      return { kind: 'unsure' }
    } finally {
      sending.current = false
      setBusy(false)
    }
  }

  return { add, busy }
}
