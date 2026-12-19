import { useRouter } from 'expo-router'
import { useState } from 'react'
import { api } from '@/lib/api'
import { errorMessage } from '@/lib/auth-api'
import type { SerialRow } from '@/lib/serial-types'
import { useOnce } from './use-once'

/** `units` is null when there was no answer; `serial` stays so it can be asked again. */
export type SerialAnswer = { serial: string; units: SerialRow[] | null; message: string | null }

/** Looks one serial up: a single match opens its page, anything else is an answer to show. */
export function useSerialFind() {
  const router = useRouter()
  const { busy, run } = useOnce()
  const [answer, setAnswer] = useState<SerialAnswer | null>(null)

  const find = (serial: string) =>
    run(async () => {
      setAnswer(null)
      try {
        const units = await api.serials.find({ serial })
        const [only] = units
        if (only && units.length === 1) {
          router.replace({ pathname: '/serial/[id]', params: { id: only.id } })
        } else setAnswer({ serial, units, message: null })
      } catch (err) {
        setAnswer({ serial, units: null, message: errorMessage(err) })
      }
    })

  return {
    busy,
    answer,
    find,
    /** The camera read something that cannot be a serial. */
    refuse: (message: string) => setAnswer({ serial: '', units: null, message }),
    clear: () => setAnswer(null),
  }
}
