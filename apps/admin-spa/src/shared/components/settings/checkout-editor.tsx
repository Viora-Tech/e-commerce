'use client'

import type { CheckoutSettingsView, PaymentAdjustment } from '@commerce/core'
import type { CheckoutSettings as Settings } from '@commerce/core/checkout-settings'
import {
  ChevronLeftIcon,
  ListTree,
  Monitor,
  Palette,
  ShoppingCart,
  Smartphone,
  X,
} from '@commerce/ui/icons'
import { cn } from '@commerce/ui/lib/utils'
import { Button } from '@commerce/ui/shadcn/button'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@commerce/ui/shadcn/select'
import { ToggleGroup, ToggleGroupItem } from '@commerce/ui/shadcn/toggle-group'
import { useState } from 'react'
import { toast } from 'sonner'
import Link from '@/components/layout/link'
import LoadFailed from '@/components/states/load-failed'
import { checkoutEditorContent } from '@/data/checkout-settings'
import { useCopy } from '@/hooks/use-copy'
import { useLoad } from '@/hooks/use-load'
import { api } from '@/lib/api-client'
import { errorText } from '@/lib/api-errors'
import { routes } from '@/lib/routes'
import CheckoutBrandingFields from './checkout-branding-fields'
import CheckoutPreviewFrame, { type CheckoutPreviewDevice } from './checkout-preview-frame'
import CheckoutSectionsPanel, { type CheckoutSettingsTarget } from './checkout-sections-panel'

type CheckoutEditorProps = {
  /** Storefront origin the preview frame loads from. */
  origin: string
  /** Signed preview token (`signThemePreviewToken`) the storefront checks before drawing. */
  previewToken: string
  /** Opened from the theme editor's page picker: exit goes back there, named so. */
  backHref?: string | null | undefined
}

type Form = { settings: Settings; codFee: PaymentAdjustment | null }
type Panel = 'sections' | 'settings'

const formOf = (v: CheckoutSettingsView): Form => ({ settings: v.settings, codFee: v.codFee })

/**
 * Settings → Checkout → Customize, Shopify's checkout editor: a full-screen editor with a top bar
 * (exit, Sections / Settings, the page being edited, desktop / mobile, Save), a side panel and the
 * store's real checkout in a frame that redraws with every unsaved change. Saving writes the
 * whole checkout settings, as Settings → Checkout does.
 */
export default function CheckoutEditor({
  origin,
  previewToken,
  backHref = null,
}: CheckoutEditorProps) {
  // Hooks
  const copy = useCopy(checkoutEditorContent)
  const [form, setForm] = useState<Form | null>(null)
  const [saved, setSaved] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [panel, setPanel] = useState<Panel>('settings')
  const [device, setDevice] = useState<CheckoutPreviewDevice>('desktop')

  const { failed, retry } = useLoad(async () => {
    const v = await api.checkoutSettings.get()
    setForm(formOf(v))
    setSaved(JSON.stringify(formOf(v)))
    return v
  })

  // Helpers
  const patchBranding = (p: Partial<Settings['branding']>) =>
    setForm((f) =>
      f ? { ...f, settings: { ...f.settings, branding: { ...f.settings.branding, ...p } } } : f,
    )
  const patchOrderNotes = (orderNotes: boolean) =>
    setForm((f) => (f ? { ...f, settings: { ...f.settings, orderNotes } } : f))

  // Event handlers
  const handleSave = async () => {
    if (!form) return
    setBusy(true)
    try {
      const next = await api.checkoutSettings.save(form)
      setForm(formOf(next))
      setSaved(JSON.stringify(formOf(next)))
      toast.success(copy.saved)
    } catch (err) {
      toast.error(errorText(err, copy.failed))
    } finally {
      setBusy(false)
    }
  }

  const handleDiscard = () => {
    if (saved) setForm(JSON.parse(saved) as Form)
  }

  const handleDevice = (values: unknown[]) => {
    const next = values[0]
    if (next === 'desktop' || next === 'mobile') setDevice(next)
  }

  const handleOpen = (target: CheckoutSettingsTarget) => {
    setPanel('settings')
    requestAnimationFrame(() =>
      document.getElementById(target)?.scrollIntoView({ behavior: 'smooth', block: 'start' }),
    )
  }

  // Render logic
  const dirty = form !== null && saved !== null && JSON.stringify(form) !== saved
  const railButton = (id: Panel, label: string, Icon: typeof ListTree) => (
    <Button
      variant="ghost"
      size="icon-sm"
      aria-label={label}
      title={label}
      aria-pressed={panel === id}
      onClick={() => setPanel(id)}
      className={cn(panel === id && 'bg-muted text-foreground')}
    >
      <Icon aria-hidden="true" />
    </Button>
  )

  return (
    <div className="flex h-dvh flex-col bg-background text-foreground">
      <header className="grid h-13 shrink-0 grid-cols-[1fr_auto_1fr] items-center gap-3 border-b border-border px-2">
        <div className="flex items-center gap-1">
          {backHref ? (
            <Button
              variant="ghost"
              size="sm"
              nativeButton={false}
              render={<Link href={backHref} />}
            >
              <ChevronLeftIcon aria-hidden="true" />
              {copy.backToTheme}
            </Button>
          ) : (
            <Button
              variant="ghost"
              size="icon-sm"
              aria-label={copy.exit}
              title={copy.exit}
              nativeButton={false}
              render={<Link href={routes.settings.checkout()} />}
            >
              <X aria-hidden="true" />
            </Button>
          )}
          <span aria-hidden="true" className="mx-1 h-5 w-px bg-border" />
          {railButton('sections', copy.sectionsTab, ListTree)}
          {railButton('settings', copy.settingsTab, Palette)}
        </div>
        <Select value="checkout" onValueChange={() => undefined}>
          <SelectTrigger aria-label={copy.page} className="h-8 min-w-40 gap-2">
            <ShoppingCart aria-hidden="true" className="size-4 text-muted-foreground" />
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="checkout">{copy.pages.checkout}</SelectItem>
            <SelectItem value="thank-you" disabled>
              {copy.pages.thankYou} · {copy.pages.soon}
            </SelectItem>
          </SelectContent>
        </Select>
        <div className="flex items-center justify-end gap-2">
          <ToggleGroup variant="segmented" value={[device]} onValueChange={handleDevice}>
            <ToggleGroupItem value="desktop" aria-label={copy.desktop} title={copy.desktop}>
              <Monitor aria-hidden />
            </ToggleGroupItem>
            <ToggleGroupItem value="mobile" aria-label={copy.mobile} title={copy.mobile}>
              <Smartphone aria-hidden />
            </ToggleGroupItem>
          </ToggleGroup>
          {dirty ? (
            <Button variant="ghost" size="sm" onClick={handleDiscard} disabled={busy}>
              {copy.discard}
            </Button>
          ) : null}
          <Button size="sm" onClick={handleSave} disabled={!dirty || busy} loading={busy}>
            {copy.save}
          </Button>
        </div>
      </header>

      {failed && !form ? (
        <div className="p-6">
          <LoadFailed failed={failed} onRetry={retry} />
        </div>
      ) : (
        <div className="flex min-h-0 flex-1">
          <aside
            aria-label={panel === 'sections' ? copy.sectionsTab : copy.settingsTab}
            className="no-scrollbar w-80 shrink-0 overflow-y-auto border-r border-border bg-background"
          >
            {panel === 'sections' ? (
              <CheckoutSectionsPanel onOpen={handleOpen} />
            ) : form ? (
              <div className="flex flex-col gap-3 p-3">
                <p className="px-1 text-body-strong text-ink-strong">{copy.settingsTab}</p>
                <CheckoutBrandingFields
                  branding={form.settings.branding}
                  orderNotes={form.settings.orderNotes}
                  onBranding={patchBranding}
                  onOrderNotes={patchOrderNotes}
                  narrow
                />
              </div>
            ) : null}
          </aside>
          <main className="flex min-w-0 flex-1 flex-col gap-2 bg-muted p-3">
            {form ? (
              <CheckoutPreviewFrame
                branding={form.settings.branding}
                orderNotes={form.settings.orderNotes}
                device={device}
                origin={origin}
                previewToken={previewToken}
              />
            ) : null}
            <p className="text-center text-caption text-muted-foreground">{copy.previewNote}</p>
          </main>
        </div>
      )}
    </div>
  )
}
