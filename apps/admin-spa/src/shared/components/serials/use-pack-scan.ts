import { cleanSerial, serialKey } from '@commerce/core/serials'
import { useRef, useState } from 'react'
import { packSerialsContent } from '@/data/serials-flows'
import { useCopy } from '@/hooks/use-copy'
import { useLoad } from '@/hooks/use-load'
import { api } from '@/lib/api-client'
import { errorText } from '@/lib/api-errors'

export type PackItem = NonNullable<
  Awaited<ReturnType<typeof api.serials.getForOrder>>
>['items'][number]

type Scan = { lineId: string; variantId: string; serial: string }

/** What the last scan said, when it was not simply right. */
export type PackNotice = {
  message: string
  /** Not in the shop's serials: it can be added as one of these products and packed. */
  unknown?: { serial: string; as: PackItem[] }
}

type PackScanArgs = {
  orderId: string
  /** The parcel being packed, when the order ships in several. */
  parcelId?: string | null | undefined
  /** False reads nothing (the card is not open yet). */
  enabled: boolean
  /** Anything that means the order changed: the items are read again. */
  reload?: unknown
  /** How much of a line goes now: 1 for all that is left, 0.5 for one of two, 0 for none. */
  share: (lineId: string) => number
}

/**
 * Serials scanned while packing an order. Each scan is checked by the API with what is on the
 * screen, one after another (a scanner types faster than the answers come back), and nothing is
 * saved until the order is packed or booked. `items` is empty when nothing on the order tracks
 * serials. Missing serials never stop anything; `problem` is only for too many.
 */
export function usePackScan({ orderId, parcelId, enabled, reload, share }: PackScanArgs) {
  // Hooks
  const copy = useCopy(packSerialsContent)
  const [scans, setScans] = useState<Scan[]>([])
  const [notice, showNotice] = useState<PackNotice | null>(null)
  const [checking, setChecking] = useState(0)
  const latest = useRef<Scan[]>([])
  const shown = useRef<PackNotice | null>(null)
  const queue = useRef<Promise<void>>(Promise.resolve())
  const order = { orderId, fulfillmentOrderId: parcelId ?? undefined }
  const { data } = useLoad(
    () => (enabled ? api.serials.getForOrder(order) : Promise.resolve(null)),
    [enabled, orderId, parcelId, reload],
  )

  // Helpers
  const keep = (next: Scan[]) => {
    latest.current = next
    setScans(next)
  }
  const setNotice = (next: PackNotice | null) => {
    shown.current = next
    showNotice(next)
  }
  const needOf = (i: PackItem) => Math.round(i.toScan * share(i.lineId))
  const scansOf = (i: PackItem, all: Scan[]) =>
    all.filter((s) => s.lineId === i.lineId && s.variantId === i.variantId)
  const roomIn = (i: PackItem) => needOf(i) - scansOf(i, latest.current).length
  const going = (data?.items ?? []).filter((i) => needOf(i) > 0)
  const payloadOf = (all: Scan[]) => {
    const byLine = new Map<string, string[]>()
    for (const i of going) {
      const mine = scansOf(i, all).map((s) => s.serial)
      if (mine.length > 0) byLine.set(i.lineId, [...(byLine.get(i.lineId) ?? []), ...mine])
    }
    return [...byLine].map(([lineId, serials]) => ({ lineId, serials }))
  }

  /* `seen`: the notice on the screen when this was scanned, the only one a right scan may clear. */
  const check = async (serial: string, seen: PackNotice | null) => {
    const r = await api.serials.checkPackScan({
      ...order,
      scanned: payloadOf(latest.current),
      serial,
    })
    if (r.result === 'unknown') {
      const as = going.filter((i) => roomIn(i) > 0)
      setNotice({ message: r.message ?? copy.checkFailed, unknown: { serial: r.serial, as } })
      return
    }
    if (r.result !== 'ok' || !r.unit) {
      setNotice({ message: r.message ?? copy.checkFailed })
      return
    }
    const variantId = r.unit.product.variantId
    const same = going.filter((i) => i.variantId === variantId)
    const open = same.filter((i) => roomIn(i) > 0)
    const item = open.find((i) => i.lineId === r.lineId) ?? open[0]
    if (!item) {
      // The order needs more of it, but not in the quantity being packed now.
      setNotice({ message: copy.enough(same[0]?.name ?? r.unit.product.title) })
      return
    }
    keep([...latest.current, { lineId: item.lineId, variantId, serial: r.unit.serial }])
    if (shown.current === seen) setNotice(null)
  }

  /* One at a time, in the order they were scanned, each against what is on the screen by then. */
  const enqueue = (work: () => Promise<void>) => {
    setChecking((n) => n + 1)
    queue.current = queue.current
      .then(work)
      .catch((err: unknown) => setNotice({ message: errorText(err, copy.checkFailed) }))
      .finally(() => setChecking((n) => n - 1))
  }

  // Event handlers
  const handleScan = (raw: string) => {
    const serial = cleanSerial(raw)
    const seen = shown.current
    if (serial) enqueue(() => check(serial, seen))
  }
  const handleAdd = (serial: string, variantId: string) => {
    const seen = shown.current
    enqueue(async () => {
      const r = await api.serials.add({ variantId, serials: [serial] })
      const refused = r.refused[0]
      if (refused) setNotice({ message: refused.message })
      else await check(serial, seen)
    })
  }
  const handleRemove = (serial: string) =>
    keep(latest.current.filter((s) => serialKey(s.serial) !== serialKey(serial)))
  const reset = () => {
    keep([])
    setNotice(null)
  }

  const items = going.map((i) => ({
    ...i,
    units: needOf(i),
    serials: scansOf(i, scans).map((s) => s.serial),
  }))
  const extra = items.reduce((n, i) => n + Math.max(0, i.serials.length - i.units), 0)

  return {
    items,
    notice,
    checking: checking > 0,
    missing: items.reduce((n, i) => n + Math.max(0, i.units - i.serials.length), 0),
    /** More serials than units being packed: say so before sending, the API would refuse it. */
    problem: extra > 0 ? copy.over(extra) : null,
    /** For the pack or the booking; undefined when nothing was scanned. */
    payload: () => {
      const lines = payloadOf(latest.current)
      return lines.length > 0 ? lines : undefined
    },
    onScan: handleScan,
    onAdd: handleAdd,
    onRemove: handleRemove,
    reset,
  }
}

export type PackScan = ReturnType<typeof usePackScan>
