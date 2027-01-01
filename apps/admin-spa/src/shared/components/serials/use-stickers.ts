'use client'

/**
 * SOURCE OF TRUTH KEYWORDS: useStickers, sticker size and paper choice
 * WHAT:  the state of "Make numbers and print stickers": the prefix and how the shop prints (from
 *        the server), the numbers that come next, making them and opening the PDF.
 * WHY:   a press that got no answer is sent again with the same request id, so it never makes a
 *        second batch; a PDF that failed never loses the numbers (`made` is kept, print again).
 * WHERE: stickers-dialog.tsx.
 */
import { prefixProblem } from '@commerce/core/serials'
import {
  DEFAULT_STICKER_PAPER,
  DEFAULT_STICKER_SIZE,
  type StickerPaper,
  type StickerSize,
  stickerPaperOf,
  stickerSizeOf,
} from '@commerce/invoices/stickers'
import { useEffect, useRef, useState } from 'react'
import { toast } from 'sonner'
import { showFile } from '@/components/shipments/show-file'
import { serialStickersContent } from '@/data/serial-stickers'
import { useCopy } from '@/hooks/use-copy'
import { api } from '@/lib/api-client'
import { errorText } from '@/lib/api-errors'

type UseStickersInput = {
  variantId: string
  /** The purchase order line being received. */
  lineId?: string | undefined
  /** Numbers made before: print again. */
  made?: string[] | undefined
  /** 0 while the typed amount is not a good number. */
  count: number
  onMade: (serials: string[]) => void
}

/** Wait for the typing to stop before asking which numbers come next. */
const TYPING_MS = 250

export function useStickers({ variantId, lineId, made: before, count, onMade }: UseStickersInput) {
  const copy = useCopy(serialStickersContent)
  const [typed, setTyped] = useState<string | null>(null)
  const [suggested, setSuggested] = useState<string | null>(null)
  const [next, setNext] = useState<{ first: string; last: string } | null>(null)
  const [choice, setChoice] = useState<{ size?: StickerSize; paper?: StickerPaper }>({})
  const [last, setLast] = useState<{ size: string; paper: string } | null>(null)
  const [made, setMade] = useState<string[] | null>(before ?? null)
  const request = useRef<{ key: string; id: string } | null>(null)

  useEffect(() => {
    if (typed !== null && (prefixProblem(typed) || count === 0)) return
    let cancelled = false
    const timer = setTimeout(
      () => {
        api.serials
          .getNumberPlan({
            variantId,
            count: Math.max(1, count),
            ...(typed === null ? {} : { prefix: typed }),
          })
          .then((plan) => {
            if (cancelled) return
            if (typed === null) setSuggested(plan.prefix)
            setNext({ first: plan.first, last: plan.last })
            setLast(plan.lastPrint)
          })
          .catch((err) => !cancelled && toast.error(errorText(err, copy.failed)))
      },
      typed === null ? 0 : TYPING_MS,
    )
    return () => {
      cancelled = true
      clearTimeout(timer)
    }
  }, [variantId, typed, count, copy.failed])

  const prefix = typed ?? suggested ?? ''
  const size = choice.size ?? (last ? stickerSizeOf(last.size) : DEFAULT_STICKER_SIZE)
  const paper = choice.paper ?? (last ? stickerPaperOf(last.paper) : DEFAULT_STICKER_PAPER)

  /** Makes the numbers when there are none yet, then opens their stickers in a tab. */
  const print = async () => {
    // Opened during the click, so the browser lets it through; the file lands in it when ready.
    const tab = window.open('', '_blank')
    if (tab) {
      tab.document.title = copy.making
      tab.document.body.textContent = copy.making
    }
    let serials = made
    try {
      if (!serials) {
        const wanted = { variantId, prefix, count, purchaseOrderLineId: lineId }
        const key = JSON.stringify(wanted)
        if (request.current?.key !== key) request.current = { key, id: crypto.randomUUID() }
        const requestId = request.current.id
        serials = (await api.serials.makeNumbers({ ...wanted, requestId, size, paper })).serials
        setMade(serials)
        onMade(serials)
      }
      showFile((await api.serials.printStickers({ variantId, serials, size, paper })).file, tab)
    } catch (err) {
      tab?.close()
      toast.error(errorText(err, serials ? copy.printFailed : copy.failed))
    }
  }

  return {
    prefix,
    setPrefix: setTyped,
    ready: suggested !== null,
    size,
    setSize: (v: StickerSize) => setChoice({ ...choice, size: v }),
    paper,
    setPaper: (v: StickerPaper) => setChoice({ ...choice, paper: v }),
    made,
    numbers: made ? { first: made[0] ?? '', last: made.at(-1) ?? '' } : next,
    print,
  }
}
