'use client'

import { CheckoutBrandingSchema } from '@commerce/core/checkout-settings'
import { type CheckoutPreviewReady, isCheckoutPreviewMessage } from '@commerce/core/theme-preview'
import { type FormEvent, useEffect, useState } from 'react'
import CheckoutForm from '@/components/checkout/checkout-form'
import type { CheckoutFormInput } from '@/lib/checkout-form-input'

type CheckoutPreviewProps = {
  /** Everything the real checkout gets, with a sample cart (`lib/checkout-preview-cart.ts`). */
  form: CheckoutFormInput
  /** The logo to fall back on when the draft has none: the theme's (null shows the store name). */
  themeLogoUrl: string | null
  /** The admin's origin; the only sender whose drafts are drawn. */
  adminOrigin: string
}

/**
 * The real checkout (`CheckoutForm`) inside the admin's checkout editor. The page verified the
 * preview token before rendering this; here it says `ready` to the admin and redraws with every
 * unsaved branding the editor posts (logo, colours, font, corners, summary background, trust
 * line, order notes). Nothing can be submitted: every form submit stops here.
 */
export default function CheckoutPreview({ form, themeLogoUrl, adminOrigin }: CheckoutPreviewProps) {
  // Hooks
  const [look, setLook] = useState(form.look)
  const [settings, setSettings] = useState(form.settings)

  useEffect(() => {
    if (window.parent === window) return
    const handleMessage = (event: MessageEvent) => {
      if (event.origin !== adminOrigin || !isCheckoutPreviewMessage(event.data)) return
      if (event.data.type !== 'checkout-preview:apply') return
      const parsed = CheckoutBrandingSchema.safeParse(event.data.branding)
      if (!parsed.success) return
      const branding = parsed.data
      setLook((l) => ({ ...l, branding, logoUrl: branding.logo?.url ?? themeLogoUrl }))
      const orderNotes = event.data.orderNotes
      setSettings((s) => ({ ...s, branding, orderNotes }))
    }
    window.addEventListener('message', handleMessage)
    const ready: CheckoutPreviewReady = { type: 'checkout-preview:ready' }
    window.parent.postMessage(ready, adminOrigin)
    return () => window.removeEventListener('message', handleMessage)
  }, [adminOrigin, themeLogoUrl])

  // Event handlers
  // A preview takes no order: stop every submit before the checkout's own handlers see it.
  const handleSubmit = (e: FormEvent) => {
    e.preventDefault()
    e.stopPropagation()
  }

  // Render logic
  return (
    <div onSubmitCapture={handleSubmit} className="contents">
      <CheckoutForm {...form} look={look} settings={settings} />
    </div>
  )
}
