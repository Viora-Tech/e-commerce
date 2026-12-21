import { useState } from 'react'
import type { NewCodeStep } from '@/lib/new-code'
import { useCodeOutcome } from './use-code-outcome'
import { useLeaveAsk } from './use-leave-ask'
import { useNewCode } from './use-new-code'
import { useRecentItems } from './use-recent-items'
import { useScanner } from './use-scanner'
import { useStockFlow } from './use-stock-flow'

/** Steps where a serial is scanned, and steps where the camera waits for the next box. */
const SERIAL_STEPS: (NewCodeStep | undefined)[] = ['round', 'label']
const READY_STEPS: (NewCodeStep | undefined)[] = ['saved', 'added', 'sent']

/**
 * The scanner page: what each read does. With nothing open, or after a save, a label is looked up;
 * in a round of serials it joins the list; while something is asked the camera reads nothing.
 */
export function useScanFlow(typed: string | null) {
  const flow = useStockFlow()
  const fresh = useNewCode(flow.location.data, typed)
  const [notProduct, setNotProduct] = useState(false)
  const [shop, setShop] = useState(false)

  const step = fresh.now?.step
  const serials = SERIAL_STEPS.includes(step)
  const ready = READY_STEPS.includes(step)
  const open = notProduct || flow.code !== '' || !!flow.added || !!step

  const read = (code: string | null, isShop: boolean) => {
    if (serials) {
      if (code) step === 'round' ? fresh.round.scan(code) : void fresh.readLabel(code)
      return true
    }
    // The last box of the round is still in front of the camera.
    if (step === 'added' && code && fresh.round.inView(code)) return false
    if (step) fresh.end()
    setShop(isShop)
    if (code) flow.find(code)
    else setNotProduct(true)
    return true
  }
  const scanner = useScanner(read, {
    every: step === 'round',
    serials,
    paused: open && !ready && (!serials || fresh.busy),
  })
  useCodeOutcome(flow, (code) => fresh.begin(code, shop), { replace: true })
  useRecentItems(flow, fresh.note)
  useLeaveAsk(fresh)

  const next = () => {
    setNotProduct(false)
    flow.clear()
    fresh.end()
  }

  return {
    flow,
    fresh,
    scanner,
    notProduct,
    open,
    ready,
    /** The camera looks for serials now. */
    serials: serials && !fresh.unsure,
    next,
    /** The same label may be read at once. */
    again: () => {
      next()
      scanner.again()
    },
  }
}
