import { useState } from 'react'
import { Alert } from 'react-native'
import { returnsHi } from '@/data/hi/returns'
import { returnsCopy } from '@/data/returns'
import { isQueued, isUnsure } from '@/lib/api-error'
import { errorMessage } from '@/lib/auth-api'
import { useCopy } from '@/lib/copy'
import { tapHaptic } from '@/lib/motion'
import { useOnce } from './use-once'
import { refreshReturns } from './use-returns'

export type ReturnActProps = {
  open: boolean
  onClose: () => void
  /** The server did not answer: the page reads the return again and offers nothing until then. */
  onUnsure: () => void
}

/**
 * One step on a return: refund, approve, decline... The call goes out once. When no clear answer
 * comes back it is never sent again; the sheet closes and the page reads what happened.
 */
export function useReturnAct({ onClose, onUnsure }: Omit<ReturnActProps, 'open'>) {
  const { act: copy } = useCopy(returnsCopy, returnsHi)
  const { busy, run } = useOnce()
  const [error, setError] = useState<string | null>(null)

  const close = () => {
    setError(null)
    onClose()
  }

  const send = (call: () => Promise<unknown>) =>
    run(async () => {
      setError(null)
      try {
        await call()
        tapHaptic()
      } catch (err) {
        if (isQueued(err)) {
          close()
          Alert.alert(copy.queued)
          return
        }
        if (!isUnsure(err)) {
          setError(errorMessage(err) ?? copy.failed)
          // Refused, often because someone else already did it: show how it stands now.
          refreshReturns().catch(() => undefined)
          return
        }
        onUnsure()
      }
      close()
      await refreshReturns().catch(() => undefined)
    })

  return { busy, error, close, send }
}
