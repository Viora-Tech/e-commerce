'use client'

import { lowestEmiPaise } from '@commerce/core/emi'
import type { EmiProvider } from '@commerce/plugin-emi/offer'
import { Alert, AlertDescription } from '@commerce/ui/shadcn/alert'
import { Input } from '@commerce/ui/shadcn/input'
import { Switch } from '@commerce/ui/shadcn/switch'
import { useEffect, useState } from 'react'
import { toast } from 'sonner'
import LoadFailedState from '@/components/apps/shared/load-failed-state'
import PageHeader from '@/components/layout/page-header'
import SaveBar from '@/components/layout/save-bar'
import SectionPageSkeleton from '@/components/layout/section-page-skeleton'
import SettingsCard from '@/components/settings/settings-card'
import SettingsRow from '@/components/settings/settings-row'
import { appsContent } from '@/data/apps'
import { emiContent } from '@/data/emi'
import { useCopy } from '@/hooks/use-copy'
import { api } from '@/lib/api-client'
import { errorText } from '@/lib/api-errors'
import { formatPaise } from '@/lib/money'
import ProviderOption from './provider-option'

type View = Awaited<ReturnType<typeof api.emi.settings.get>>
type Settings = View['settings']

/** Example price for the preview: ₹12,000, or the merchant's minimum when that is higher. */
const PREVIEW_PAISE = 1_200_000

/** The status line's tone: live is good news, off is quiet, anything else needs a look. */
const TONE: Partial<Record<View['readiness'], 'success' | 'neutral' | 'warning'>> = {
  ready: 'success',
  off: 'neutral',
}

/** The one thing to tell; each provider row says what it still needs. */
function statusOf(view: View, copy: (typeof emiContent)['status']): string {
  switch (view.readiness) {
    case 'ready':
      return copy.ready
    case 'off':
      return copy.off
    case 'no-provider':
      return copy.noProvider
    default:
      return copy.notReady
  }
}

/** Providers in one order (the server keeps a fixed one), so ticking back is not "unsaved". */
const sorted = (s: Settings) => ({ ...s, providers: [...s.providers].sort() })

/** On/off, which providers, lowest price, and a preview of the shopper's line, each in its own
 *  card in the app frame like Loyalty and Affiliates (8 Dec 2026). */
export default function SettingsPage() {
  // Hooks
  const copy = useCopy(emiContent)
  const apps = useCopy(appsContent)
  const [view, setView] = useState<View | null>(null)
  const [form, setForm] = useState<Settings | null>(null)
  const [busy, setBusy] = useState(false)

  /** The first read failed: Try again instead of a blank page. */
  const [loadFailed, setLoadFailed] = useState(false)
  const [loadAttempt, setLoadAttempt] = useState(0)
  // biome-ignore lint/correctness/useExhaustiveDependencies: `loadAttempt` is Try again
  useEffect(() => {
    setLoadFailed(false)
    api.emi.settings.get().then(
      (v) => {
        setView(v)
        setForm(v.settings)
      },
      () => setLoadFailed(true),
    )
  }, [loadAttempt])

  // Helpers
  const patch = (next: Partial<Settings>) => setForm((f) => (f ? { ...f, ...next } : f))
  const toggleProvider = (id: EmiProvider, on: boolean) =>
    setForm((f) =>
      f
        ? {
            ...f,
            providers: on
              ? [...f.providers.filter((p) => p !== id), id]
              : f.providers.filter((p) => p !== id),
          }
        : f,
    )

  // Event handlers
  const handleSave = async () => {
    if (!form) return
    setBusy(true)
    try {
      const next = await api.emi.settings.save(form)
      setView(next)
      setForm(next.settings)
      toast.success(copy.saved)
    } catch (err) {
      toast.error(errorText(err, copy.failed))
    } finally {
      setBusy(false)
    }
  }

  const handleDiscard = () => setForm(view?.settings ?? null)

  const handleMinPrice = (value: string) => {
    const rupees = Math.min(1_000_000, Number(value.replace(/\D/g, '')) || 0)
    patch({ minPricePaise: rupees * 100 })
  }

  // Early returns
  if ((!view || !form) && loadFailed) {
    return (
      <LoadFailedState
        size="page"
        heading={apps.couldNotLoad.settings}
        onRetry={() => setLoadAttempt((n) => n + 1)}
      />
    )
  }
  if (!view || !form) return <SectionPageSkeleton cards={4} />

  // Render logic
  const status = statusOf(view, copy.status)
  const examplePaise = Math.max(PREVIEW_PAISE, form.minPricePaise)
  const dirty = JSON.stringify(sorted(form)) !== JSON.stringify(sorted(view.settings))

  return (
    // Loyalty's and Affiliates' column: about 50rem, centred, one card per setting.
    <div className="mx-auto flex w-full max-w-[50rem] flex-col gap-5">
      <SaveBar
        open={dirty}
        message={copy.unsaved}
        saveLabel={copy.save}
        discardLabel={copy.discard}
        onSave={handleSave}
        onDiscard={handleDiscard}
        saving={busy}
      />
      <PageHeader title={copy.title} summary={copy.subtitle} />
      <Alert tone={TONE[view.readiness] ?? 'warning'}>
        <AlertDescription>{status}</AlertDescription>
      </Alert>
      <SettingsCard title={copy.show.title}>
        <SettingsRow label={copy.show.label} description={copy.show.help} htmlFor="emi-enabled">
          <Switch
            id="emi-enabled"
            checked={form.enabled}
            onCheckedChange={(v) => patch({ enabled: v })}
          />
        </SettingsRow>
      </SettingsCard>
      <SettingsCard title={copy.providers.title} description={copy.providers.help}>
        <div className="flex flex-col gap-3">
          {view.providers.map((p) => (
            <ProviderOption
              key={p.id}
              id={p.id}
              status={p.status}
              checked={form.providers.includes(p.id)}
              officialWidget={view.officialWidget}
              onCheckedChange={(on) => toggleProvider(p.id, on)}
            />
          ))}
        </div>
      </SettingsCard>
      <SettingsCard title={copy.minPrice.title}>
        <SettingsRow
          label={copy.minPrice.label}
          description={copy.minPrice.help}
          htmlFor="emi-min-price"
        >
          <Input
            id="emi-min-price"
            inputMode="numeric"
            className="max-w-40"
            value={String(Math.round(form.minPricePaise / 100))}
            onChange={(e) => handleMinPrice(e.target.value)}
          />
        </SettingsRow>
      </SettingsCard>
      <SettingsCard title={copy.preview.title}>
        <div className="flex flex-col gap-1">
          <span className="text-body text-muted-foreground">
            {copy.preview.example(formatPaise(examplePaise))}
          </span>
          <span className="text-body text-primary">
            {copy.preview.line(formatPaise(lowestEmiPaise(examplePaise)))}
          </span>
          <span className="text-caption text-muted-foreground">{copy.preview.note}</span>
        </div>
      </SettingsCard>
    </div>
  )
}
