import { useState } from 'react'
import { api } from '@/lib/api'
import { isQueued, isUnsure } from '@/lib/api-error'
import { errorMessage } from '@/lib/auth-api'
import { answerHaptic } from '@/lib/motion'
import { afterSave, keptScans, shelfScans, toSend } from '@/lib/serial-scan'
import { useOnce } from './use-once'
import { refreshSerials } from './use-serials'

export type ShelfNote =
  | { kind: 'saved'; n: number }
  /** No answer: the scans are still on the list, and sending them again adds nothing twice. */
  | { kind: 'failed' }
  | { kind: 'queued' }
  | { kind: 'refused'; message: string | null }

/** Puts scanned units that are already in stock on record. The stock count does not change. */
export function useShelfSave(variantId: string) {
  const { busy, run } = useOnce()
  const [note, setNote] = useState<ShelfNote | null>(null)
  const id = shelfScans(variantId)

  const save = () =>
    run(async () => {
      const serials = toSend(keptScans.get(id))
      if (serials.length === 0) return
      setNote(null)
      try {
        const answer = await api.serials.add({ variantId, serials })
        const left = afterSave(keptScans.get(id), answer)
        keptScans.update(id, () => left)
        const bad = answer.refused.filter((r) => r.reason !== 'in_stock').length
        setNote({ kind: 'saved', n: serials.length - bad })
        answerHaptic(bad === 0)
        refreshSerials().catch(() => undefined)
      } catch (err) {
        if (isQueued(err)) {
          keptScans.clear(id)
          setNote({ kind: 'queued' })
        } else if (isUnsure(err)) setNote({ kind: 'failed' })
        else setNote({ kind: 'refused', message: errorMessage(err) })
      }
    })

  return { busy, note, save }
}
