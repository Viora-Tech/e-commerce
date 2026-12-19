import { useQueryClient } from '@tanstack/react-query'
import { useState } from 'react'
import { api } from '@/lib/api'
import { isQueued, isUnsure } from '@/lib/api-error'
import { errorMessage } from '@/lib/auth-api'
import { newShipment } from '@/lib/ship-flow'
import type { BookedParcel, BookInput } from '@/lib/shipment-types'
import { useOnce } from './use-once'
import { refreshShipping } from './use-ship'

/** `unsure`: no answer and the order could not be read, so booking again waits for that read. */
export type BookProblem =
  | { kind: 'refused'; message: string | null }
  | { kind: 'queued' }
  | { kind: 'unsure' }
  | { kind: 'notBooked' }

/**
 * Books a parcel once. The server books an order's parcel only once (it holds the order and hands
 * back the live shipment), and when the answer is lost the order is read before anyone can tap
 * Book again, so a dropped connection never turns into a second parcel.
 */
export function useBookParcel(
  orderId: string,
  beforeId: string | null,
  onBooked: (parcel: BookedParcel) => void,
) {
  const client = useQueryClient()
  const { busy, run } = useOnce()
  const [problem, setProblem] = useState<BookProblem | null>(null)

  const finish = (parcel: BookedParcel) => {
    setProblem(null)
    onBooked(parcel)
    refreshShipping(client).catch(() => undefined)
  }

  const look = async () => {
    try {
      const order = await api.orders.get({ id: orderId })
      const found = newShipment(order?.shipment, beforeId)
      if (found) finish(found)
      else setProblem({ kind: 'notBooked' })
    } catch {
      setProblem({ kind: 'unsure' })
    }
  }

  const book = (input: BookInput) =>
    run(async () => {
      setProblem(null)
      try {
        finish(await api.orders.createShipment(input))
      } catch (err) {
        if (isQueued(err)) setProblem({ kind: 'queued' })
        else if (isUnsure(err)) await look()
        else setProblem({ kind: 'refused', message: errorMessage(err) })
      }
    })

  return { busy, problem, book, check: () => run(look), clear: () => setProblem(null) }
}
