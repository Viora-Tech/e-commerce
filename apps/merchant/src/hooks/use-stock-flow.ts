import { useState } from 'react'
import { Alert } from 'react-native'
import type { StockAsk } from '@/components/stock-add-sheet'
import { productsHi } from '@/data/hi/products'
import { productsCopy } from '@/data/products'
import { fill, useCopy } from '@/lib/copy'
import { count } from '@/lib/format'
import type { StockReason } from '@/lib/product-edit'
import { itemName } from '@/lib/product-words'
import { showSuccess } from '@/lib/success'
import { useAddStock, useCodeLookup, useUnitLookup } from './use-add-stock'
import { useMember } from './use-member'
import { useCanEditStock, useCanScanCodes, useProductStats, useStockLocation } from './use-products'

/** The server's own default, until the store's answer is in. */
const LOW_DEFAULT = 5

type Added = { title: string; body: string; variantId: string; onHand: number }

/** What a code turned out to be; null until both look-ups have answered. */
export type CodeOutcome = 'product' | 'unit' | 'choose' | 'new' | null

/**
 * From one code to stock added, the same for a typed code (Add stock) and a scanned one (Scan):
 * look it up, pick the variant, say how many, confirm, send. A code alone changes nothing. It is
 * looked up as a product's code and as one piece's serial; `outcome` says which it is, and `new`
 * goes on in hooks/use-new-code.ts.
 */
export function useStockFlow() {
  const words = useCopy(productsCopy, productsHi)
  const member = useMember()
  const allowed = useCanScanCodes()
  const canAdd = useCanEditStock()
  const location = useStockLocation(allowed)
  const stats = useProductStats()
  const [code, setCode] = useState('')
  const [pickedId, setPickedId] = useState<string | null>(null)
  const lookup = useCodeLookup(code)
  const unitLookup = useUnitLookup(code)
  const stock = useAddStock()
  const [ask, setAsk] = useState<StockAsk | null>(null)
  const [asking, setAsking] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [unsure, setUnsure] = useState(false)
  const [added, setAdded] = useState<Added | null>(null)
  // Grows with every stock added, so the field comes back empty and open for the next code.
  const [round, setRound] = useState(0)

  const copy = words.addPage
  const matches = code ? (lookup.data ?? []) : []
  const units = code ? (unitLookup.data ?? []) : []
  const single = matches.length === 1 && units.length === 0
  const found = single ? matches[0] : matches.find((m) => m.variantId === pickedId)
  // A known product opens even when the serials could not be looked up; "new" needs both answers.
  const failed = lookup.isError || (matches.length === 0 && unitLookup.isError)
  const looking = lookup.isFetching || unitLookup.isFetching
  // "Nobody has this code" from a minute ago may be out of date, so it waits for the new answer.
  const pending =
    !failed && (lookup.isPending || unitLookup.isPending || (matches.length === 0 && looking))
  const outcome: CodeOutcome =
    !code || failed || pending
      ? null
      : units.length === 0
        ? matches.length > 0
          ? 'product'
          : 'new'
        : units.length === 1 && matches.length === 0
          ? 'unit'
          : 'choose'

  const retry = () => {
    lookup.refetch()
    unitLookup.refetch()
  }

  const find = (next: string) => {
    setPickedId(null)
    setAdded(null)
    setUnsure(false)
    if (next === code) retry()
    else setCode(next)
  }

  /** Back to no code at all (the scanner, before the next label). */
  const clear = () => {
    setCode('')
    setPickedId(null)
    setAdded(null)
    setUnsure(false)
  }

  const askToAdd = (units: number) => {
    if (!found) return
    const name = itemName(found.productTitle, found.variantTitle)
    setAsk({ variantId: found.variantId, name, units, from: found.onHand })
    setError(null)
    setUnsure(false)
    setAsking(true)
  }

  const confirm = async (reason: StockReason) => {
    const at = location.data
    if (!ask || !at) return
    setError(null)
    const { variantId, units, name } = ask
    const result = await stock.add({ variantId, locationId: at.id, delta: units, reason })
    if (!result) return
    if (result.kind === 'refused') {
      setError(result.message ?? words.noAnswer)
      return
    }
    setAsking(false)
    if (result.kind === 'unsure') {
      setUnsure(true)
      return
    }
    if (result.kind === 'queued') {
      Alert.alert(name, words.sentForApproval)
      return
    }
    setAdded({
      title: fill(copy.done, { n: count(units), name }),
      body: fill(copy.doneBody, { location: at.name, total: count(result.total) }),
      variantId,
      onHand: result.total,
    })
    setCode('')
    setPickedId(null)
    setRound((r) => r + 1)
    showSuccess('stockSaved')
  }

  return {
    member,
    allowed,
    location,
    /** The member may change stock; without it a known product is only shown. */
    canAdd,
    /** The member may save something here and there is a place to count it. */
    ready: allowed && !!location.data,
    code,
    matches,
    units,
    outcome,
    pending: !!code && pending,
    /** Why the code could not be looked up. */
    failure: code && failed ? (lookup.error ?? unitLookup.error) : null,
    retry,
    found,
    added,
    unsure,
    round,
    finding: looking && !stock.busy,
    lowThreshold: stats.data?.lowStockThreshold ?? LOW_DEFAULT,
    find,
    clear,
    pick: setPickedId,
    askToAdd,
    sheet: {
      ask,
      open: asking,
      busy: stock.busy,
      error,
      locationName: location.data?.name ?? '',
      onConfirm: confirm,
      onClose: () => setAsking(false),
    },
  }
}

export type StockFlow = ReturnType<typeof useStockFlow>
