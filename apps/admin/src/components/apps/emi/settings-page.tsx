'use client'

import type { EmiProvider } from '@commerce/plugin-emi/offer'
import { Alert, AlertDescription } from '@commerce/ui/shadcn/alert'
import { useEffect, useState } from 'react'
import { toast } from 'sonner'
import LoadFailedState from '@/components/apps/shared/load-failed-state'
import PageHeader from '@/components/layout/page-header'
import SaveBar from '@/components/layout/save-bar'
import SectionPageSkeleton from '@/components/layout/section-page-skeleton'
import { appsContent } from '@/data/apps'
import { emiContent } from '@/data/emi'
import { useCopy } from '@/hooks/use-copy'
import { api } from '@/lib/api-client'
import { errorText } from '@/lib/api-errors'
import CashfreeCard from './cashfree-card'
import EmiPreview from './emi-preview'
import type { OfferCode } from './offer-codes-picker'
import OffersCard from './offers-card'
import PlacementsCard from './placements-card'
import RazorpayCard from './razorpay-card'
import SetupChecklist from './setup-checklist'
import SnapmintCard from './snapmint-card'

type View = Awaited<ReturnType<typeof api.emi.settings.get>>
type Settings = View['settings']

/** Sample price for the preview and the No Cost EMI cost hint: ₹25,000, or the minimum when higher. */
const SAMPLE_PAISE = 2_500_000

/** The status line's tone: live is good news, off is quiet, anything else needs a look. */
const TONE: Partial<Record<View['readiness'], 'success' | 'neutral' | 'warning'>> = {
  ready: 'success',
  off: 'neutral',
}

/** The one thing to tell; each provider card says what it still needs. */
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

/** Providers in one order (the server keeps a fixed one), so turning one back on is not "unsaved". */
const sorted = (s: Settings) => ({ ...s, providers: [...s.providers].sort() })

/**
 * EMI & offers' page (Figma "EMI · Redesign" frame 3, 8 Dec 2026), in the app frame like
 * Loyalty and Affiliates: one card per provider (Razorpay EMI, Snapmint, Cashfree EMI) with what
 * it offers, then "Where shoppers see it"; on the right the live preview of the product page's
 * cards and the setup checklist. The Offers card (9 Dec 2026) sits under "Where shoppers see it".
 * One Save for everything.
 */
export default function SettingsPage() {
  // Hooks
  const copy = useCopy(emiContent)
  const apps = useCopy(appsContent)
  const [view, setView] = useState<View | null>(null)
  const [form, setForm] = useState<Settings | null>(null)
  const [busy, setBusy] = useState(false)
  const [codes, setCodes] = useState<OfferCode[] | null>(null)
  const [codesFailed, setCodesFailed] = useState(false)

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
  // The Offers card's code picker; a member without Discounts access sees the message instead.
  useEffect(() => {
    api.emi.offerCodes().then(setCodes, () => setCodesFailed(true))
  }, [])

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
  const statusOfProvider = (id: EmiProvider) =>
    view?.providers.find((p) => p.id === id)?.status ?? 'not-connected'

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
  if (!view || !form) return <SectionPageSkeleton cards={5} />

  // Render logic
  const samplePaise = Math.max(SAMPLE_PAISE, form.minPricePaise)
  const dirty = JSON.stringify(sorted(form)) !== JSON.stringify(sorted(view.settings))

  return (
    // The app frame's column, widened for the preview beside the settings (Figma frame 3).
    <div className="mx-auto flex w-full max-w-[72rem] flex-col gap-5">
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
        <AlertDescription>{statusOf(view, copy.status)}</AlertDescription>
      </Alert>
      <div className="grid items-start gap-5 lg:grid-cols-[minmax(0,1fr)_22rem]">
        <div className="flex min-w-0 flex-col gap-5">
          <RazorpayCard
            status={statusOfProvider('razorpay')}
            on={form.providers.includes('razorpay')}
            onToggle={(on) => toggleProvider('razorpay', on)}
            settings={form.razorpay}
            onChange={(razorpay) => patch({ razorpay })}
            samplePaise={samplePaise}
          />
          <SnapmintCard
            status={statusOfProvider('snapmint')}
            on={form.providers.includes('snapmint')}
            onToggle={(on) => toggleProvider('snapmint', on)}
            settings={form.snapmint}
            onChange={(snapmint) => patch({ snapmint })}
          />
          <CashfreeCard
            status={statusOfProvider('cashfree')}
            on={form.providers.includes('cashfree')}
            onToggle={(on) => toggleProvider('cashfree', on)}
          />
          <PlacementsCard
            enabled={form.enabled}
            onEnabled={(enabled) => patch({ enabled })}
            placements={form.placements}
            onPlacements={(placements) => patch({ placements })}
            offersText={form.offersText}
            onOffersText={(offersText) => patch({ offersText })}
            minPricePaise={form.minPricePaise}
            onMinPrice={(minPricePaise) => patch({ minPricePaise })}
          />
          <OffersCard
            offers={form.offers}
            onChange={(offers) => patch({ offers })}
            codes={codes}
            codesFailed={codesFailed}
          />
        </div>
        <div className="flex flex-col gap-5 lg:sticky lg:top-20">
          <EmiPreview form={form} samplePaise={samplePaise} />
          <SetupChecklist providers={view.providers} />
        </div>
      </div>
    </div>
  )
}
