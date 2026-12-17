'use client'

import { useState } from 'react'
import { toast } from 'sonner'
import { exchangeDetailContent } from '@/data/aftercare'
import { useCopy } from '@/hooks/use-copy'
import { errorText } from '@/lib/api-errors'

/**
 * One button's work on an exchange or claim: busy while it runs, says what it did (the text `run`
 * returns), then reads the page again. Resolves false when it failed.
 */
export function useReturnAction(onChanged: () => void) {
  const copy = useCopy(exchangeDetailContent)
  const [busy, setBusy] = useState(false)
  const act = async (run: () => Promise<string>): Promise<boolean> => {
    setBusy(true)
    try {
      toast.success(await run())
      onChanged()
      return true
    } catch (err) {
      toast.error(errorText(err, copy.failed))
      return false
    } finally {
      setBusy(false)
    }
  }
  return { busy, act }
}
