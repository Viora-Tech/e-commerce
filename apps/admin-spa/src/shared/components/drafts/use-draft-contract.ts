'use client'

import { useEffect, useRef, useState } from 'react'
import { api } from '@/lib/api-client'
import {
  applyDraftContract,
  type DraftContractTerms,
  NOTHING_APPLIED,
} from './draft-contract-state'
import type { DraftFormState } from './draft-form-state'

const LOOKUP_DELAY_MS = 300

/**
 * The signed contract a new draft's customer buys under, with its payment terms and prices put on
 * the form a moment after the customer or the products change (`companyContracts.draftTerms`).
 * The staff can change both afterwards. Null for a saved draft, a customer without a company
 * contract, or a store that does not use contracts.
 */
export function useDraftContract(
  enabled: boolean,
  form: DraftFormState,
  onChange: (next: Partial<DraftFormState>) => void,
): DraftContractTerms | null {
  // Hooks
  const [terms, setTerms] = useState<DraftContractTerms | null>(null)
  const applied = useRef(NOTHING_APPLIED)
  const latest = useRef({ form, onChange })
  useEffect(() => {
    latest.current = { form, onChange }
  })
  const customerId = form.customerId || null
  const variantIds = [...new Set(form.lines.map((l) => l.variantId).filter(Boolean))].sort()
  const key = JSON.stringify([customerId, variantIds, form.lines.map((l) => l.key)])

  // biome-ignore lint/correctness/useExhaustiveDependencies: `key` is the question's content; the array itself changes on every render.
  useEffect(() => {
    if (!enabled) return
    let live = true
    const asked = Object.fromEntries(
      latest.current.form.lines.map((l) => [l.key, l.unitPricePaise]),
    )
    const handleAnswer = (answer: DraftContractTerms | null) => {
      if (!live) return
      setTerms(answer)
      const r = applyDraftContract(latest.current.form, applied.current, answer, asked)
      applied.current = r.applied
      if (r.next) latest.current.onChange(r.next)
    }
    const timer = setTimeout(() => {
      if (customerId) {
        api.companyContracts
          .draftTerms({ customerId, variantIds })
          .then(handleAnswer)
          .catch(() => undefined)
      } else handleAnswer(null)
    }, LOOKUP_DELAY_MS)
    return () => {
      live = false
      clearTimeout(timer)
    }
  }, [key, enabled])

  return terms
}
