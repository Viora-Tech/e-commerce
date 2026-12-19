import { useState } from 'react'
import { api } from '@/lib/api'
import { isQueued, isUnsure } from '@/lib/api-error'
import { errorMessage } from '@/lib/auth-api'
import { answerHaptic } from '@/lib/motion'
import { keptScans, lineScans, outstanding, receiptLanded, toSend } from '@/lib/serial-scan'
import type { PurchaseLine, PurchaseOrder, Receipt } from '@/lib/serial-types'
import { useOnce } from './use-once'
import { refreshSerials } from './use-serials'

/** A dropped connection does not stop the server: let it finish before its count is read. */
const SETTLE_MS = 2000

export type ReceiveProblem =
  | { kind: 'refused'; message: string | null }
  | { kind: 'queued' | 'notSaved' }
  | { kind: 'tooMany'; left: number }
  /** No answer, and the order could not be read: nothing is sent again until it is. */
  | { kind: 'unsure'; before: number; accepted: number }
  | { kind: 'changed'; came: number; asked: number }

export type Received = { units: number; serials: number; leftOut: Receipt['serials']['refused'] }

/**
 * Adds counted units of one purchase order line to stock with their serials. Receiving the same
 * units twice would count them twice, so after a lost answer the order is read again and only a
 * count that did not move lets the member send it once more.
 */
export function useReceive(po: PurchaseOrder | undefined, line: PurchaseLine | undefined) {
  const { busy, run } = useOnce()
  const [problem, setProblem] = useState<ReceiveProblem | null>(null)
  const [received, setReceived] = useState<Received | null>(null)

  const read = async () => {
    const fresh = await api.purchaseOrders.get({ id: po?.id ?? '' })
    return fresh.lines.find((l) => l.id === line?.id)
  }

  const finish = (done: Received) => {
    if (line) keptScans.clear(lineScans(line.id))
    setProblem(null)
    setReceived(done)
    answerHaptic(true)
    refreshSerials().catch(() => undefined)
  }

  const look = async (before: number, accepted: number, serials: number) => {
    try {
      const now = (await read())?.received ?? before
      const landed = receiptLanded(before, now, accepted)
      if (landed === 'done') finish({ units: accepted, serials, leftOut: [] })
      else if (landed === 'notSaved') setProblem({ kind: 'notSaved' })
      else {
        setProblem({ kind: 'changed', came: now - before, asked: accepted })
        refreshSerials().catch(() => undefined)
      }
    } catch {
      setProblem({ kind: 'unsure', before, accepted })
    }
  }

  const serialsNow = () => (line ? toSend(keptScans.get(lineScans(line.id))) : [])

  const receive = (accepted: number) =>
    run(async () => {
      if (!po || !line) return
      setProblem(null)
      const serials = serialsNow()
      let before: number
      try {
        // Read first: someone else may have received part of it since this page was opened.
        const fresh = await read()
        const left = fresh ? outstanding(fresh) : 0
        before = fresh?.received ?? 0
        if (accepted > left) {
          setProblem({ kind: 'tooMany', left })
          refreshSerials().catch(() => undefined)
          return
        }
      } catch (err) {
        setProblem({ kind: 'refused', message: errorMessage(err) })
        return
      }
      try {
        const receipt = await api.purchaseOrders.receive({
          id: po.id,
          receipts: [{ lineId: line.id, accepted, serials }],
        })
        finish({
          units: receipt.units,
          serials: receipt.serials.added,
          leftOut: receipt.serials.refused,
        })
      } catch (err) {
        if (isQueued(err)) {
          // The request carries the scans; sending them again would ask for the units twice.
          keptScans.clear(lineScans(line.id))
          setProblem({ kind: 'queued' })
        } else if (isUnsure(err)) {
          await new Promise((resolve) => setTimeout(resolve, SETTLE_MS))
          await look(before, accepted, serials.length)
        } else setProblem({ kind: 'refused', message: errorMessage(err) })
      }
    })

  return {
    busy,
    problem,
    received,
    receive,
    /** After "not certain": reads the order again and sends nothing. */
    check: () =>
      run(async () => {
        if (problem?.kind === 'unsure') {
          await look(problem.before, problem.accepted, serialsNow().length)
        }
      }),
    clear: () => setProblem(null),
    again: () => setReceived(null),
  }
}
