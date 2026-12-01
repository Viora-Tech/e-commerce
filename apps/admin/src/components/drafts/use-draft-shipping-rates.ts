'use client'

import { isAbroad } from '@commerce/core/checkout-address'
import { useEffect, useState } from 'react'
import { addressPayload } from '@/components/drafts/draft-address-state'
import { type DraftFormState, linePayload } from '@/components/drafts/draft-form-state'
import { api } from '@/lib/api-client'

/** The store's rates for the draft's address (`orders.quoteDraftShipping`). */
export type DraftShippingQuote = Awaited<ReturnType<typeof api.orders.quoteDraftShipping>>

export type DraftRatesState =
  /** India, or an address not complete yet: only a typed charge. */
  | { kind: 'off'; reason: 'home' | 'no_address' }
  | { kind: 'loading' }
  | { kind: 'failed' }
  | { kind: 'done'; quote: DraftShippingQuote }

/**
 * "Add shipping" rates for a draft going abroad, asked when the dialog opens: the market's
 * zone rates and the courier's live services (ShipGlobal), as checkout quotes them. India keeps
 * the typed charge it had.
 */
export function useDraftShippingRates(
  open: boolean,
  form: DraftFormState,
  valuePaise: number,
): DraftRatesState {
  const [state, setState] = useState<DraftRatesState>({ kind: 'loading' })
  const place = addressPayload(form.address, form.phone)
  const abroad = isAbroad(form.address.countryCode)
  const request = place
    ? {
        lines: form.lines.map(linePayload),
        valuePaise: Math.max(0, valuePaise),
        to: { countryCode: place.countryCode, pincode: place.pincode, stateCode: place.stateCode },
      }
    : null
  const key = JSON.stringify(request)

  // biome-ignore lint/correctness/useExhaustiveDependencies: `key` is the request's content; the object itself changes on every render.
  useEffect(() => {
    if (!open || !abroad || !request || request.lines.length === 0) return
    let live = true
    setState({ kind: 'loading' })
    api.orders
      .quoteDraftShipping(request)
      .then((quote) => live && setState({ kind: 'done', quote }))
      .catch(() => live && setState({ kind: 'failed' }))
    return () => {
      live = false
    }
  }, [open, abroad, key])

  if (!abroad) return { kind: 'off', reason: 'home' }
  if (!request) return { kind: 'off', reason: 'no_address' }
  return state
}
