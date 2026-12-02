'use client'

import type { CheckoutBranding } from '@commerce/core/checkout-settings'
import { Monitor, Smartphone } from '@commerce/ui/icons'
import { ToggleGroup, ToggleGroupItem } from '@commerce/ui/shadcn/toggle-group'
import { useState } from 'react'
import DataCard from '@/components/layout/data-card'
import CheckoutBrandingFields from '@/components/settings/checkout-branding-fields'
import CheckoutBrandingPreview, {
  type PreviewDevice,
} from '@/components/settings/checkout-branding-preview'
import { checkoutBrandingContent } from '@/data/checkout-settings'
import { useCopy } from '@/hooks/use-copy'

type CheckoutBrandingSettingsProps = {
  branding: CheckoutBranding
  orderNotes: boolean
  storeName: string
  onBranding: (patch: Partial<CheckoutBranding>) => void
  /** Leave out where only the branding changes, as in a rollout. The GSTIN box is a form
   *  field, set in Form fields (#67). */
  onOrderNotes?: (on: boolean) => void
}

/**
 * A rollout's checkout branding change: the branding fields with a sketch of the checkout beside
 * them. Settings → Checkout edits branding in the full-screen checkout editor instead
 * (`checkout-editor.tsx`), over the real storefront checkout.
 */
export default function CheckoutBrandingSettings({
  branding,
  orderNotes,
  storeName,
  onBranding,
  onOrderNotes,
}: CheckoutBrandingSettingsProps) {
  // Hooks
  const copy = useCopy(checkoutBrandingContent)
  const [device, setDevice] = useState<PreviewDevice>('desktop')

  // Event handlers
  const handleDevice = (values: unknown[]) => {
    const next = values[0]
    if (next === 'desktop' || next === 'phone') setDevice(next)
  }

  // Render logic

  return (
    <div className="grid items-start gap-4 xl:grid-cols-[minmax(0,1fr)_minmax(0,1.15fr)]">
      <div className="flex min-w-0 flex-col gap-4">
        <p className="text-body text-muted-foreground">{copy.intro}</p>
        <CheckoutBrandingFields
          branding={branding}
          orderNotes={orderNotes}
          onBranding={onBranding}
          onOrderNotes={onOrderNotes}
        />
      </div>

      {/* Stays in view while the choices scroll, and scrolls on its own when taller than the
          screen (#67); a sticky card taller than the screen looked like it scrolled away. */}
      <div className="no-scrollbar min-w-0 xl:sticky xl:top-6 xl:max-h-[calc(100dvh-6rem)] xl:self-start xl:overflow-y-auto">
        <DataCard
          title={copy.preview.heading}
          subtitle={copy.preview.description}
          action={
            <ToggleGroup variant="segmented" value={[device]} onValueChange={handleDevice}>
              <ToggleGroupItem
                value="desktop"
                aria-label={copy.preview.desktop}
                title={copy.preview.desktop}
              >
                <Monitor aria-hidden />
              </ToggleGroupItem>
              <ToggleGroupItem
                value="phone"
                aria-label={copy.preview.phone}
                title={copy.preview.phone}
              >
                <Smartphone aria-hidden />
              </ToggleGroupItem>
            </ToggleGroup>
          }
        >
          <CheckoutBrandingPreview
            branding={branding}
            orderNotes={orderNotes}
            device={device}
            storeName={storeName}
          />
        </DataCard>
      </div>
    </div>
  )
}
