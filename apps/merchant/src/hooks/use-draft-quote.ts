import { useQuery } from '@tanstack/react-query'
import { api } from '@/lib/api'
import { isAbroad, missingParts } from '@/lib/draft-address'
import { deliveryCharge, type QuoteState } from '@/lib/draft-delivery'
import {
  codeState,
  type DraftForm,
  draftBill,
  lineInputs,
  ships as needsDelivery,
  nextStep,
} from '@/lib/draft-form'
import { useDebounced } from './use-debounced'

/** Quick taps on the stepper ask the store once. */
const SETTLE_MS = 350

/** A discount code checked against these items; its words come from the server's answer. */
function useCodeCheck(form: DraftForm, shippingPaise: number, enabled: boolean) {
  const code = form.discount.kind === 'code' ? form.discount.code : ''
  const ask = {
    code,
    lines: lineInputs(form.items),
    email: form.customer?.email || null,
    stateCode: codeState(form),
    shippingPaise,
  }
  return useQuery({
    queryKey: ['drafts', 'code', ask],
    queryFn: () => api.orders.checkDraftDiscount(ask),
    enabled: enabled && code !== '' && form.items.length > 0,
  })
}

/**
 * What the store says about the order being made: its delivery rates, whether the discount code
 * holds, and the bill from both. A code is asked twice: once without delivery (what it takes off
 * decides "free above ₹999"), then with the delivery it may waive.
 */
export function useDraftQuote(form: DraftForm) {
  const settled = useDebounced(form, SETTLE_MS)
  const resting = settled === form
  const { address, discount } = settled
  const hasCode = discount.kind === 'code'

  const first = useCodeCheck(settled, 0, hasCode)
  const firstDone = !hasCode || first.isSuccess || first.isError
  const items = settled.items.reduce((sum, i) => sum + i.quantity * i.pricePaise, 0)
  const off =
    discount.kind === 'amount' ? discount.paise : first.data?.ok ? first.data.amountPaise : 0

  const ships = needsDelivery(settled.items)
  const whole = !!address && (isAbroad(address) || missingParts(address).length === 0)
  const asked = ships && whole
  const ask = {
    lines: lineInputs(settled.items),
    valuePaise: Math.max(0, items - off),
    to: {
      countryCode: address?.countryCode ?? 'IN',
      pincode: address?.pincode.trim() ?? '',
      stateCode: address?.stateCode.trim() ?? '',
    },
  }
  const rates = useQuery({
    queryKey: ['drafts', 'shipping', ask],
    queryFn: () => api.orders.quoteDraftShipping(ask),
    enabled: asked && firstDone,
  })
  const quote: QuoteState =
    !resting || !firstDone ? undefined : rates.isError ? 'failed' : rates.data

  const delivery = deliveryCharge(form.delivery, quote, { ships, asked })
  const known = delivery.state !== 'loading' && delivery.state !== 'failed'
  const last = useCodeCheck(settled, delivery.paise, hasCode && known && firstDone)
  const codeFailed = resting && hasCode && (first.isError || last.isError)
  const check = resting && hasCode && !codeFailed ? (last.data ?? null) : null

  const step = nextStep(form, delivery, check)
  return {
    delivery,
    quote,
    check,
    codeFailed,
    bill: draftBill(form, delivery, check),
    /** The total still hangs on an answer, so it is not shown as final. */
    open: !resting || delivery.state === 'loading' || (hasCode && !check && !codeFailed),
    step: codeFailed && step === 'wait' ? ('code' as const) : resting ? step : (step ?? 'wait'),
    retryRates: () => void rates.refetch(),
    retryCode: () => {
      if (first.isError) void first.refetch()
      if (last.isError) void last.refetch()
    },
  }
}

export type DraftQuote = ReturnType<typeof useDraftQuote>
