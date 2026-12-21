import { useRef, useState } from 'react'
import { api } from '@/lib/api'
import { answerHaptic } from '@/lib/motion'
import { type NewCodeItem, ROUND } from '@/lib/new-code'
import { addScan, keptScans, scanKey, stillInView } from '@/lib/serial-scan'
import type { SerialRow } from '@/lib/serial-types'
import { useSerialBatch } from './use-serial-batch'

type RoundOptions = {
  item: NewCodeItem | null
  /** Boxes are being scanned now: the list is open and nothing is on its way to the server. */
  open: boolean
  /** The serial belongs to a piece already, so it did not join the list. */
  onTaken: (serial: string, unit: SerialRow) => void
}

/**
 * New serials scanned one after another (Figma "box after box"). Each one is looked up before it
 * joins the list; without an answer it joins anyway, and Finish checks it again on the server.
 */
export function useNewRound({ item, open, onTaken }: RoundOptions) {
  const own = item ? [item.barcode, item.sku] : []
  const batch = useSerialBatch(ROUND, { own })
  const seen = useRef(new Map<string, number>())
  const asked = useRef(new Set<string>())
  const [checking, setChecking] = useState(0)

  const add = async (raw: string) => {
    const key = scanKey(raw)
    // Twice, the product's own code or no serial at all: said at once, without asking the server.
    if (addScan(keptScans.get(ROUND), raw, Date.now(), { own }).result !== 'added') {
      batch.type(raw)
      return
    }
    if (asked.current.has(key)) return
    asked.current.add(key)
    setChecking(asked.current.size)
    const units = await api.serials.find({ serial: raw.trim() }).catch(() => [])
    // The round ended while this was looked up.
    if (!asked.current.has(key)) return
    asked.current.delete(key)
    setChecking(asked.current.size)
    const unit = units.find((u) => u.product.variantId === item?.variantId) ?? units[0]
    if (!unit) {
      batch.type(raw)
      return
    }
    answerHaptic(false)
    batch.hush()
    onTaken(raw.trim(), unit)
  }

  /** The label is still in front of the camera, or was a moment ago. */
  const inView = (code: string) => stillInView(seen.current, code, Date.now())

  return {
    batch: { ...batch, type: (raw: string) => void add(raw) },
    checking: checking > 0,
    inView,
    /** From the camera, which reports a label many times while it is in view. */
    scan: (code: string) => {
      const still = inView(code)
      if (open && !still) void add(code)
    },
    /**
     * The camera reads for the round again: a label that stayed in front of it while something was
     * asked is not a new box.
     */
    resume: () => {
      for (const key of seen.current.keys()) seen.current.set(key, Date.now())
    },
    /** What is still being looked up belongs to a round that is over. */
    cancel: () => {
      asked.current = new Set()
      setChecking(0)
    },
    /** The code that opened the round is its first box; it was looked up already. */
    first: (code: string) => {
      inView(code)
      const { scans } = addScan(keptScans.get(ROUND), code, Date.now())
      keptScans.update(ROUND, () => scans)
    },
  }
}
