import { useState } from 'react'
import { api } from '@/lib/api'
import { isQueued } from '@/lib/api-error'
import { errorMessage } from '@/lib/auth-api'
import { answerHaptic } from '@/lib/motion'
import { addPick, keptPicks, packId, pickedLines } from '@/lib/pack-serials'
import { addScan } from '@/lib/serial-scan'
import type { PackingItem, PackScan } from '@/lib/serial-types'
import { useKept } from './use-kept'
import { useOnce } from './use-once'
import { refreshSerials } from './use-serials'

/** The scan on screen. `failed`: no answer yet, so the number stays here to be checked again. */
export type PackAnswer = {
  serial: string
  scan: PackScan | null
  failed: boolean
  message: string | null
}

/**
 * Checks one scanned unit against the order and, once the member says so, keeps it for the
 * booking. Nothing is sold or moved here; the serials go out with Create shipment.
 */
export function usePackScan(
  orderId: string,
  parcelId: string | null,
  items: PackingItem[],
  queued: string,
) {
  const { busy, run } = useOnce()
  const [answer, setAnswer] = useState<PackAnswer | null>(null)
  const [unread, setUnread] = useState<'product' | 'notSerial' | null>(null)
  const id = packId(orderId, parcelId)
  const picks = useKept(keptPicks, id)

  const ask = (serial: string) =>
    api.serials.checkPackScan({
      orderId,
      fulfillmentOrderId: parcelId ?? undefined,
      scanned: pickedLines(keptPicks.get(id)),
      serial,
    })

  const keep = (scan: PackScan) => {
    const { unit, lineId } = scan
    if (scan.result !== 'ok' || !unit || !lineId) return false
    const pick = { lineId, variantId: unit.product.variantId, serial: unit.serial }
    keptPicks.update(id, (picks) => addPick(picks, pick))
    setAnswer(null)
    return true
  }

  const check = (serial: string) =>
    run(async () => {
      setAnswer({ serial, scan: null, failed: false, message: null })
      try {
        const scan = await ask(serial)
        setAnswer({ serial, scan, failed: false, message: null })
        answerHaptic(scan.result === 'ok')
      } catch (err) {
        setAnswer({ serial, scan: null, failed: true, message: errorMessage(err) })
      }
    })

  /**
   * What the camera or the member gave. False when it was not a serial: the retail barcode and the
   * maker's web page are on the box too, and neither is asked about.
   */
  const read = (code: string | null): boolean => {
    const { result } = addScan([], code ?? '', 0, { own: items.map((i) => i.sku) })
    const bad = result === 'product' || result === 'notSerial' ? result : null
    setUnread(bad)
    setAnswer(null)
    if (code && !bad) check(code)
    return bad === null
  }

  /** An unknown number that is the right box: put it on record, then keep it. */
  const addAndPack = (item: PackingItem, onKept: () => void) =>
    run(async () => {
      if (!answer?.scan) return
      const { serial, scan } = answer
      const say = (message: string | null) => setAnswer({ serial, scan, failed: false, message })
      try {
        const added = await api.serials.add({ variantId: item.variantId, serials: [serial] })
        // "In stock" is fine here: the first try went in and only its answer was lost.
        const refused = added.refused.find((r) => r.reason !== 'in_stock')
        if (refused) return say(refused.message)
        refreshSerials().catch(() => undefined)
        const again = await ask(serial)
        if (keep(again)) onKept()
        else setAnswer({ serial, scan: again, failed: false, message: null })
      } catch (err) {
        if (isQueued(err)) say(queued)
        else setAnswer({ serial, scan, failed: true, message: errorMessage(err) })
      }
    })

  return {
    id,
    picks,
    busy,
    answer,
    unread,
    read,
    check,
    keep,
    addAndPack,
    clear: () => setAnswer(null),
  }
}

export type PackScanFlow = ReturnType<typeof usePackScan>
