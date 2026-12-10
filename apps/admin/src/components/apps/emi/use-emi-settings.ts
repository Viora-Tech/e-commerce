'use client'

import type { EmiProvider, EmiProviderStatus } from '@commerce/plugin-emi/offer'
import { useEffect, useState } from 'react'
import { toast } from 'sonner'
import { emiContent } from '@/data/emi'
import { useCopy } from '@/hooks/use-copy'
import { api } from '@/lib/api-client'
import { errorText } from '@/lib/api-errors'

export type EmiView = Awaited<ReturnType<typeof api.emi.settings.get>>
export type EmiSettings = EmiView['settings']

/** Providers in one order (the server keeps a fixed one), so turning one back on is not "unsaved". */
const sorted = (s: EmiSettings) => ({ ...s, providers: [...s.providers].sort() })

/**
 * The EMI & offers settings every page of the app reads and saves (Overview, Gateways,
 * Placements, Offers; one page until 10 Dec 2026): the saved view, the form being edited, and
 * one Save that sends the whole form, as the single page did.
 */
export function useEmiSettings() {
  const copy = useCopy(emiContent)
  const [view, setView] = useState<EmiView | null>(null)
  const [form, setForm] = useState<EmiSettings | null>(null)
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

  const patch = (next: Partial<EmiSettings>) => setForm((f) => (f ? { ...f, ...next } : f))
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
  const statusOf = (id: EmiProvider): EmiProviderStatus =>
    view?.providers.find((p) => p.id === id)?.status ?? 'not-connected'

  const save = async () => {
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

  return {
    view,
    form,
    busy,
    loadFailed,
    retry: () => setLoadAttempt((n) => n + 1),
    patch,
    toggleProvider,
    statusOf,
    save,
    discard: () => setForm(view?.settings ?? null),
    dirty:
      view !== null &&
      form !== null &&
      JSON.stringify(sorted(form)) !== JSON.stringify(sorted(view.settings)),
  }
}

export type EmiSettingsState = ReturnType<typeof useEmiSettings>
