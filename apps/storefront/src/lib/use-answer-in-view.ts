'use client'

import { useEffect } from 'react'
import type { CheckoutProblem } from '@/lib/checkout-result'
import { showAnswer } from '@/lib/checkout-scroll'

/**
 * On a phone Pay sits in the bottom bar while the shop's answer ("Order again?", a refusal, a
 * sold-out item) is drawn further down or up the page: bring each new answer into view.
 */
export function useAnswerInView(problem: CheckoutProblem | null): void {
  useEffect(() => {
    if (problem === null) return
    const frame = requestAnimationFrame(showAnswer)
    return () => cancelAnimationFrame(frame)
  }, [problem])
}
