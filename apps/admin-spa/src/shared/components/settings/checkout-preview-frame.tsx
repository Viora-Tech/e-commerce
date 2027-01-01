'use client'

import type { CheckoutBranding } from '@commerce/core/checkout-settings'
import {
  type CheckoutPreviewApply,
  isCheckoutPreviewMessage,
  THEME_PREVIEW_PARAM,
} from '@commerce/core/theme-preview'
import { cn } from '@commerce/ui/lib/utils'
import { Spinner } from '@commerce/ui/shadcn/spinner'
import { useEffect, useRef, useState } from 'react'
import { checkoutEditorContent } from '@/data/checkout-settings'
import { useCopy } from '@/hooks/use-copy'

export type CheckoutPreviewDevice = 'desktop' | 'mobile'

type CheckoutPreviewFrameProps = {
  branding: CheckoutBranding
  orderNotes: boolean
  device: CheckoutPreviewDevice
  /** Storefront origin; also the only origin messages go to and come from. */
  origin: string
  previewToken: string
}

const DEVICE_WIDTH: Record<CheckoutPreviewDevice, string> = {
  desktop: 'w-full',
  mobile: 'w-[24.375rem] max-w-full',
}

/**
 * The store's real checkout in a frame (storefront `/checkout-preview`, the same signed token as
 * the theme editor's preview). Once the storefront has checked the token it says `ready`; from
 * then on every unsaved branding change is posted to it and the checkout redraws.
 */
export default function CheckoutPreviewFrame({
  branding,
  orderNotes,
  device,
  origin,
  previewToken,
}: CheckoutPreviewFrameProps) {
  // Hooks
  const copy = useCopy(checkoutEditorContent)
  // Counts page loads inside the frame; each one announces itself and needs the draft again.
  const [loads, setLoads] = useState(0)
  const frame = useRef<HTMLIFrameElement>(null)

  useEffect(() => {
    const onMessage = (event: MessageEvent) => {
      if (event.origin !== origin || event.source !== frame.current?.contentWindow) return
      if (isCheckoutPreviewMessage(event.data) && event.data.type === 'checkout-preview:ready') {
        setLoads((n) => n + 1)
      }
    }
    window.addEventListener('message', onMessage)
    return () => window.removeEventListener('message', onMessage)
  }, [origin])

  useEffect(() => {
    if (loads === 0) return
    const message: CheckoutPreviewApply = { type: 'checkout-preview:apply', branding, orderNotes }
    frame.current?.contentWindow?.postMessage(message, origin)
  }, [loads, branding, orderNotes, origin])

  // Render logic
  const ready = loads > 0
  const src = `${origin}/checkout-preview?${THEME_PREVIEW_PARAM}=${encodeURIComponent(previewToken)}`

  return (
    <div className="relative flex min-h-0 flex-1 justify-center overflow-hidden">
      <iframe
        ref={frame}
        src={src}
        title={copy.frame}
        className={cn(
          'h-full rounded-lg border border-border bg-card transition-[width] duration-300',
          DEVICE_WIDTH[device],
        )}
      />
      {ready ? null : (
        <div className="absolute inset-x-0 top-4 flex justify-center">
          <span className="flex items-center gap-2 rounded-full border border-border bg-card px-3 py-1.5 text-caption text-muted-foreground shadow-sm">
            <Spinner className="size-3.5" />
            {copy.loading}
          </span>
        </div>
      )}
    </div>
  )
}
