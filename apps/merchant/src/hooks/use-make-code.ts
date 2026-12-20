import { useState } from 'react'
import { Alert } from 'react-native'
import { discountsCopy } from '@/data/discounts'
import { discountsHi } from '@/data/hi/discounts'
import { api } from '@/lib/api'
import { isQueued, isUnsure } from '@/lib/api-error'
import { errorMessage } from '@/lib/auth-api'
import { useCopy } from '@/lib/copy'
import { tapHaptic } from '@/lib/motion'
import { codeExists, refreshDiscounts } from './use-discounts'
import { useOnce } from './use-once'

type DiscountInput = Parameters<typeof api.discounts.create>[0]

/**
 * Makes one discount code. After an unclear answer the code is looked up in the store instead of
 * being made a second time: `ready` when it is there, `lost` when it is not.
 */
export function useMakeCode(onClose: () => void) {
  const copy = useCopy(discountsCopy, discountsHi)
  const { busy, run } = useOnce()
  const [step, setStep] = useState<'ask' | 'ready' | 'lost'>('ask')
  const [error, setError] = useState<string | null>(null)

  const make = (input: DiscountInput & { code: string }) =>
    run(async () => {
      setError(null)
      try {
        await api.discounts.create(input)
        setStep('ready')
        tapHaptic()
      } catch (err) {
        if (isQueued(err)) {
          onClose()
          Alert.alert(copy.queued)
          return
        }
        if (!isUnsure(err)) {
          const taken = (err as { code?: unknown }).code === 'CONFLICT'
          setError(taken ? copy.quick.taken : (errorMessage(err) ?? copy.failed))
          return
        }
        const made = await codeExists(input.code).catch(() => false)
        setStep(made ? 'ready' : 'lost')
        if (!made) setError(copy.quick.lost)
      }
      await refreshDiscounts().catch(() => undefined)
    })

  return { busy, step, error, setError, make }
}
