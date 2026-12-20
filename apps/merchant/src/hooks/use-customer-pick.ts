import { useState } from 'react'
import { api } from '@/lib/api'
import { isQueued } from '@/lib/api-error'
import { errorMessage } from '@/lib/auth-api'
import type { Contact } from '@/lib/draft-contact'
import type { CustomerDetail } from '@/lib/people-types'
import { queryClient } from '@/lib/query-client'
import { useOnce } from './use-once'

type Words = { failed: string; queued: string }

/** The customer the server says has this email or number already. */
const existingId = (err: unknown): string | null => {
  const e = err as { code?: unknown; data?: { existingId?: unknown } } | null
  const id = e?.data?.existingId
  return e?.code === 'CONFLICT' && typeof id === 'string' ? id : null
}

/**
 * Reads a picked customer whole (their address comes with them), or adds a new one first. Adding
 * twice is safe: the server answers a second try with the customer it already has.
 */
export function useCustomerPick(onPick: (customer: CustomerDetail) => void, words: Words) {
  const { busy, run } = useOnce()
  const [error, setError] = useState<string | null>(null)
  const [stuck, setStuck] = useState(false)

  const read = async (id: string) => {
    const found = await api.customers.get({ id })
    if (!found) throw new Error('not found')
    onPick(found)
  }

  const pick = (id: string) =>
    run(async () => {
      setError(null)
      await read(id).catch((err) => setError(errorMessage(err) ?? words.failed))
    })

  const create = (contact: Contact) =>
    run(async () => {
      setError(null)
      try {
        const { id } = await api.customers
          .create({
            name: contact.name,
            ...(contact.phone ? { phone: contact.phone } : {}),
            ...(contact.email ? { email: contact.email } : {}),
          })
          .catch((err) => {
            const known = existingId(err)
            if (!known) throw err
            return { id: known }
          })
        await read(id)
        queryClient.invalidateQueries({ queryKey: ['customers'] }).catch(() => undefined)
      } catch (err) {
        const queued = isQueued(err)
        setStuck(queued)
        setError(queued ? words.queued : (errorMessage(err) ?? words.failed))
      }
    })

  return { busy, error, stuck, setError, pick, create }
}
