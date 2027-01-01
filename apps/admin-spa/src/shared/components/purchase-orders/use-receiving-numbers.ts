'use client'

/**
 * SOURCE OF TRUTH KEYWORDS: useReceivingNumbers, numbers made for a purchase order line
 * WHAT:  our own serial numbers made for each line of an order that is not received yet, and
 *        whether each product gets made numbers or scanned ones.
 * WHY:   the stickers may be on the boxes long before anyone presses Receive, so the server keeps
 *        the numbers and this reads them every time Receive items opens.
 * WHERE: receive-dialog.tsx, receive-serial-lines.tsx.
 */
import { serialKey } from '@commerce/core/serials'
import { useEffect, useState } from 'react'
import { toast } from 'sonner'
import { receiveSerialsContent } from '@/data/serials-flows'
import { useCopy } from '@/hooks/use-copy'
import { api } from '@/lib/api-client'

type LineNumbers = Awaited<ReturnType<typeof api.serials.getReceivingNumbers>>[number]

export function useReceivingNumbers(purchaseOrderId: string, wanted: boolean) {
  const copy = useCopy(receiveSerialsContent)
  const [lines, setLines] = useState<LineNumbers[] | null>(null)

  useEffect(() => {
    if (!wanted) return
    let cancelled = false
    setLines(null)
    api.serials
      .getReceivingNumbers({ purchaseOrderId })
      .then((found) => !cancelled && setLines(found))
      .catch(() => {
        if (cancelled) return
        setLines([])
        toast.error(copy.numbersFailed)
      })
    return () => {
      cancelled = true
    }
  }, [purchaseOrderId, wanted, copy.numbersFailed])

  const of = (lineId: string) => lines?.find((l) => l.lineId === lineId)

  return {
    loading: wanted && lines === null,
    numberingOf: (lineId: string) => of(lineId)?.numbering ?? null,
    /** The made numbers nobody scanned into the box: a scanned sticker counts once. */
    madeOf: (lineId: string, scanned: readonly string[]) => {
      const keys = new Set(scanned.map(serialKey))
      return (of(lineId)?.made ?? []).filter((s) => !keys.has(serialKey(s)))
    },
    add: (lineId: string, serials: string[]) =>
      setLines((now) =>
        (now ?? []).some((l) => l.lineId === lineId)
          ? (now ?? []).map((l) =>
              l.lineId === lineId ? { ...l, numbering: 'made', made: [...l.made, ...serials] } : l,
            )
          : [...(now ?? []), { lineId, numbering: 'made', made: serials }],
      ),
  }
}

export type ReceivingNumbers = ReturnType<typeof useReceivingNumbers>
