'use client'

import { announceCartAdded, trackCommerce } from '@commerce/blocks'
import type { DrawerTheme } from '@commerce/blocks/cart-upsell'
import {
  type BreakActions,
  type BreakLook,
  type BreakProduct,
  breakSelectionOf,
  QuantityBreakCards,
  type QuantityBreakDeal,
  quantityBreaksContent,
  setPageVariant,
  useBreakSelection,
} from '@commerce/blocks/quantity-breaks'
import { useEffect, useEffectEvent, useState } from 'react'
import { createPortal } from 'react-dom'
import {
  type BreakForm,
  dressTheme,
  findBreakForm,
  formOf,
  watchThemeForm,
} from './liquid-break-form'

type LiquidQuantityBreaksProps = {
  deal: QuantityBreakDeal
  product: BreakProduct
  /** The imported theme's colours; null when another theme is live (a theme preview). */
  theme: DrawerTheme | null
  /** The look of the cards above the theme's buy button; null where the merchant placed the block. */
  look: BreakLook | null
  actions: BreakActions
}

/**
 * Quantity breaks on an imported (Liquid) theme: the tier cards right above the theme's own
 * product form, following the variant its picker writes into the form, and the theme's Add to
 * cart (its sticky bar's too) adding the picked tier instead of one. Where there is no such form
 * (our own themes, a sold out product) it finds nothing and draws nothing.
 */
export default function LiquidQuantityBreaks({
  deal,
  product,
  theme,
  look,
  actions,
}: LiquidQuantityBreaksProps) {
  // Hooks
  const [form, setForm] = useState<BreakForm | null>(null)
  const [error, setError] = useState<string | null>(null)
  const picked = useBreakSelection(product.id)

  useEffect(
    () =>
      watchThemeForm(() =>
        setForm((held) => {
          const found = findBreakForm(product)
          return held?.host === found?.host && held?.variantId === found?.variantId ? held : found
        }),
      ),
    [product],
  )

  useEffect(() => {
    if (form) setPageVariant(product.id, form.variantId)
  }, [form, product.id])

  const add = useEffectEvent(async (button: HTMLButtonElement | null) => {
    const pick = breakSelectionOf(product.id)
    if (!pick) return
    setError(pick.problem)
    if (pick.problem) return
    button?.setAttribute('aria-busy', 'true')
    if (button) button.disabled = true
    const refused = await pick.add().catch(() => ({ error: quantityBreaksContent.failed }))
    button?.removeAttribute('aria-busy')
    if (button) button.disabled = false
    if (refused) return setError(refused.error)
    trackCommerce({
      name: 'AddToCart',
      productId: product.id,
      variantId: form?.variantId ?? product.variants[0]?.id ?? '',
      valuePaise: pick.totalPaise,
      numItems: pick.count,
    })
    announceCartAdded({ button, variantId: form?.variantId })
  })

  useEffect(() => {
    // Capture on the window: before the theme's own script takes the form's submit.
    const onSubmit = (e: SubmitEvent) => {
      const target = formOf(e.target, product)
      if (!target || !breakSelectionOf(product.id)) return
      e.preventDefault()
      e.stopImmediatePropagation()
      void add(e.submitter instanceof HTMLButtonElement ? e.submitter : null)
    }
    window.addEventListener('submit', onSubmit, true)
    return () => window.removeEventListener('submit', onSubmit, true)
  }, [product])

  useEffect(
    () => (picked && form ? dressTheme(product, picked) : undefined),
    [picked, form, product],
  )

  // Early returns
  if (!form) return null

  // Render logic
  return createPortal(
    <div className="mb-4! flex flex-col gap-2">
      {look ? (
        <QuantityBreakCards
          deal={deal}
          product={product}
          look={look}
          theme={theme}
          actions={actions}
        />
      ) : null}
      {error ? (
        <p role="alert" className="m-0! text-[0.875rem]! font-medium text-[#b3261e]!">
          {error}
        </p>
      ) : null}
    </div>,
    form.host,
  )
}
