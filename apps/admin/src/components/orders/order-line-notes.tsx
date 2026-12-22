'use client'

import { createContext, type ReactNode, useContext, useMemo } from 'react'
import { orderRequestsContent } from '@/data/order-requests'
import { useCopy, useFormat } from '@/hooks/use-copy'
import { routes } from '@/lib/routes'
import type { OrderDetail } from './order-detail-types'
import { type LineMarks, NO_MARKS, requestMarks } from './order-requests'
import type { ReplacementView } from './use-order-replacement'
import type { OrderReturns } from './use-order-returns'

const Marks = createContext<Record<string, LineMarks>>({})

/** The badges beside and the notes under each product, by order line id. */
export const useLineMarks = () => useContext(Marks)

type OrderLineNotesProps = {
  order: OrderDetail
  returns: OrderReturns | null
  replacement: ReplacementView | null
  children: ReactNode
}

/**
 * Gives every product list on the order page its badges and notes: on the old order a replaced
 * product is crossed out with a "Replacement" row under it linking #2624, "Free replacement" over "For #2287" on the new one, so the packer
 * knows why it is ₹0.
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
  const marks = useMemo(() => {
    const all = requestMarks(returns?.returns ?? [], copy, fmt)
    const old = replacement?.isReplacement
      ? replacement.orders.find((o) => o.id === replacement.link.replacesOrderId)
      : undefined
    if (!old) return all
    const free = {
      text: copy.notes.freeFor.before,
      link: `#${old.number}`,
      after: copy.notes.freeFor.after,
      href: routes.orders.detail(old.id),
    }
    for (const l of order.lines) {
      if (l.unitPricePaise !== 0) continue
      const own = all[l.id] ?? NO_MARKS
      all[l.id] = {
        ...own,
        badges: [{ text: copy.badges.free, tone: 'info' }, ...own.badges],
        notes: [free, ...own.notes],
      }
    }
    return all
  }, [order, returns, replacement, copy, fmt])

  return <Marks.Provider value={marks}>{children}</Marks.Provider>
}
