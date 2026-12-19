import { useRef, useState } from 'react'
import { answerHaptic } from '@/lib/motion'
import { addScan, keptScans, type ScanResult, stillInView, undoScan } from '@/lib/serial-scan'
import { useKept } from './use-kept'

type BatchOptions = {
  /** No more than this many boxes. */
  limit?: number
  /** The product's own codes, which are on the box too and are never its serial. */
  own: (string | null | undefined)[]
  /** A sheet is open over the camera: nothing is read behind it. */
  paused?: boolean
}

/** What the last read did, for the line above the list. */
export type Said = { result: ScanResult; serial: string }

/** Boxes scanned one after another into a list that stays until it is saved (lib/serial-scan.ts). */
export function useSerialBatch(id: string, { limit, own, paused = false }: BatchOptions) {
  const scans = useKept(keptScans, id)
  const seen = useRef(new Map<string, number>())
  const [said, setSaid] = useState<Said | null>(null)

  const add = (raw: string) => {
    // Read from the store, not from the last draw: two labels can come in between two draws.
    const { scans: next, result } = addScan(keptScans.get(id), raw, Date.now(), { limit, own })
    if (result === 'added') keptScans.update(id, () => next)
    setSaid({ result, serial: raw.trim() })
    answerHaptic(result === 'added')
  }

  return {
    scans,
    said,
    /** From the camera, which reports a label many times while it is in view. */
    scan: (code: string | null) => {
      if (!paused && code && !stillInView(seen.current, code, Date.now())) add(code)
    },
    type: add,
    undo: (key: string) => {
      keptScans.update(id, (now) => undoScan(now, key))
      setSaid(null)
    },
    hush: () => setSaid(null),
  }
}

export type SerialBatch = ReturnType<typeof useSerialBatch>
