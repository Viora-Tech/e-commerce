'use client'

import { createContext, type ReactNode, useContext, useMemo } from 'react'
import { orderRequestsContent } from '@/data/order-requests'
import { useCopy, useFormat } from '@/hooks/use-copy'
import { routes } from '@/lib/routes'
import type { OrderDetail } from './order-detail-types'
import { type LineNote, requestNotes } from './order-requests'
import type { ReplacementView } from './use-order-replacement'
import type { OrderReturns } from './use-order-returns'

const Notes = createContext<Record<string, LineNote[]>>({})

/** The notes under each product, by order line id. */
export const useLineNotes = () => useContext(Notes)

type OrderLineNotesProps = {
  order: OrderDetail
  returns: OrderReturns | null
  replacement: ReplacementView | null
  children: ReactNode
}

/**
 * Gives every product list on the order page its notes: "Replaced on 21 Dec · #2624" on the old
 * order, "Free replacement for #2287" on the new one, so the packer knows why it is ₹0.
 */
export default function OrderLineNotes({
  order,
  returns,
  replacement,
  children,
}: OrderLineNotesProps) {
  // Hooks
  const copy = useCopy(orderRequestsContent)
  const fmt = useFormat()
  const notes = useMemo(() => {
    const all = requestNotes(returns?.returns ?? [], copy, fmt)
    const old = replacement?.isReplacement
      ? replacement.orders.find((o) => o.id === replacement.link.replacesOrderId)
      : undefined
    if (!old) return all
    const free = {
      text: copy.notes.freeFor,
      link: `#${old.number}`,
      href: routes.orders.detail(old.id),
    }
    for (const l of order.lines) {
      if (l.unitPricePaise === 0) all[l.id] = [free, ...(all[l.id] ?? [])]
    }
    return all
  }, [order, returns, replacement, copy, fmt])

  return <Notes.Provider value={notes}>{children}</Notes.Provider>
}
