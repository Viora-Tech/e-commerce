'use client'

import { type ReactNode, useEffect, useRef, useState } from 'react'
import {
  AFFORDABILITY_ELEMENT_ID,
  claimAffordabilitySlot,
  isDarkTheme,
  loadAffordabilityScript,
  releaseAffordabilitySlot,
  renderAffordability,
} from './razorpay-affordability'

type EmiRazorpayWidgetProps = {
  /** The store's public Razorpay key id (`rzp_…`). */
  keyId: string
  amountPaise: number
  /** The plans list is open: only then is Razorpay's script fetched. */
  active: boolean
  /** Our worked-out plans, shown until (and unless) Razorpay's widget draws. */
  children: ReactNode
}

const DARK_QUERY = '(prefers-color-scheme: dark)'

/**
 * Razorpay's official Affordability Widget inside the plans list, with the merchant's real
 * lenders, plans and offers. Our worked-out plans stay when the script is blocked or fails,
 * when another copy of the list already holds the widget (Razorpay finds it by id), and in the
 * dark theme (the widget's dark mode is a Razorpay Dashboard setting we cannot read).
 */
export default function EmiRazorpayWidget({
  keyId,
  amountPaise,
  active,
  children,
}: EmiRazorpayWidgetProps) {
  // Hooks
  const [shown, setShown] = useState(false)
  const slot = useRef<HTMLDivElement>(null)

  useEffect(() => {
    const el = slot.current
    if (!el || !active || amountPaise <= 0) return
    const root = document.documentElement
    if (isDarkTheme(root, window.matchMedia(DARK_QUERY).matches)) return
    const owner = {}
    if (!claimAffordabilitySlot(owner)) return
    let live = true
    el.id = AFFORDABILITY_ELEMENT_ID
    loadAffordabilityScript(document, window)
      .then(() => {
        if (live) setShown(renderAffordability(window, { key: keyId, amount: amountPaise }))
      })
      .catch(() => {
        if (live) setShown(false)
      })
    return () => {
      live = false
      releaseAffordabilitySlot(owner)
      el.removeAttribute('id')
      el.replaceChildren()
      setShown(false)
    }
  }, [keyId, amountPaise, active])

  return (
    <>
      {shown ? null : children}
      <div ref={slot} className={shown ? 'emi-offers__widget is-shown' : 'emi-offers__widget'} />
    </>
  )
}
