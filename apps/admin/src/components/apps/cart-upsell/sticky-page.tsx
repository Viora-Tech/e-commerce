'use client'

import { CartStickyButton } from '@commerce/blocks/cart-upsell'
import type { StickyCart } from '@commerce/core/cart-upsell'
import { Braces } from '@commerce/ui/icons'
import { Button } from '@commerce/ui/shadcn/button'
import { Switch } from '@commerce/ui/shadcn/switch'
import { Textarea } from '@commerce/ui/shadcn/textarea'
import { useState } from 'react'
import { toast } from 'sonner'
import LoadFailedState from '@/components/apps/shared/load-failed-state'
import DataCard from '@/components/layout/data-card'
import PageHeader from '@/components/layout/page-header'
import SectionPageSkeleton from '@/components/layout/section-page-skeleton'
import { TILE } from '@/components/status/tile-tone'
import { cartUpsellStickyContent } from '@/data/cart-upsell-sticky'
import { useCopy } from '@/hooks/use-copy'
import { useLoad } from '@/hooks/use-load'
import { api } from '@/lib/api-client'
import { errorText } from '@/lib/api-errors'
import StickyDesignCard from './sticky-design-card'
import TileTitle from './tile-title'

const HOME = '/apps/cart-upsell'

/**
 * Upcart's Sticky cart: the on/off switch and Save in the header; Button design (icon,
 * position, devices, pages, count) and Custom CSS on the left; a browser-frame preview with the
 * button on the right. Colours are the theme's buttons.
 */
export default function CartUpsellStickyPage() {
  // Hooks
  const copy = useCopy(cartUpsellStickyContent)
  const state = useLoad(() => api.cartUpsell.stickyCart())

  // Early returns
  if (state.failed) {
    return (
      <div className="mx-auto flex w-full max-w-[60rem] flex-col gap-6">
        <PageHeader title={copy.title} back={{ label: copy.back, href: HOME }} />
        <LoadFailedState
          size="page"
          heading={copy.loadFailed}
          failed={state.failed}
          onRetry={state.retry}
        />
      </div>
    )
  }
  if (!state.data) return <SectionPageSkeleton cards={2} title={copy.title} />

  // Render logic
  return <StickyForm initial={state.data} />
}

/** The form once the saved settings are in. */
function StickyForm({ initial }: { initial: StickyCart }) {
  // Hooks
  const copy = useCopy(cartUpsellStickyContent)
  const [value, setValue] = useState(initial)
  const [saved, setSaved] = useState(JSON.stringify(initial))
  const [busy, setBusy] = useState(false)

  // Event handlers
  const handleSave = async () => {
    setBusy(true)
    try {
      const next = await api.cartUpsell.saveStickyCart(value)
      setValue(next)
      setSaved(JSON.stringify(next))
      toast.success(copy.saved)
    } catch (err) {
      toast.error(errorText(err, copy.failed))
    } finally {
      setBusy(false)
    }
  }

  // Render logic
  const dirty = JSON.stringify(value) !== saved
  return (
    <div className="mx-auto flex w-full max-w-[60rem] flex-col gap-6">
      <PageHeader
        title={copy.title}
        back={{ label: copy.back, href: HOME }}
        actions={
          <>
            <label htmlFor="cu-sticky-on" className="text-body-strong">
              {value.enabled ? copy.enabled : copy.disabled}
            </label>
            <Switch
              id="cu-sticky-on"
              checked={value.enabled}
              onCheckedChange={(on) => setValue({ ...value, enabled: on })}
            />
            <Button disabled={!dirty || busy} onClick={handleSave}>
              {copy.save}
            </Button>
          </>
        }
      />
      <div className="grid gap-4 md:grid-cols-[minmax(0,1fr)_16rem] md:items-start">
        <div className="flex flex-col gap-4">
          <StickyDesignCard value={value} onChange={(patch) => setValue({ ...value, ...patch })} />
          <DataCard
            title={
              <TileTitle icon={Braces} tone={TILE.other}>
                {copy.css.title}
              </TileTitle>
            }
          >
            <div className="flex flex-col gap-2">
              <p className="text-caption text-muted-foreground">{copy.css.help}</p>
              <Textarea
                aria-label={copy.css.title}
                spellCheck={false}
                maxLength={5000}
                className="min-h-[10rem] font-mono text-caption"
                value={value.css}
                onChange={(e) => setValue({ ...value, css: e.target.value })}
              />
            </div>
          </DataCard>
        </div>
        <figure
          aria-label={copy.preview.label}
          className="relative m-0 h-[16rem] overflow-hidden rounded-xl border border-line bg-card md:sticky md:top-4"
        >
          <div className="flex items-center gap-1.5 border-b border-line px-3 py-2.5">
            {[0, 1, 2].map((i) => (
              <span key={i} aria-hidden className="size-2.5 rounded-full bg-muted" />
            ))}
            <span aria-hidden className="ml-2 h-3 flex-1 rounded-full bg-muted" />
          </div>
          <CartStickyButton
            look={{ ...value, devices: 'all' }}
            count={1}
            href="#"
            label={copy.preview.cart}
            preview
          />
        </figure>
      </div>
    </div>
  )
}
