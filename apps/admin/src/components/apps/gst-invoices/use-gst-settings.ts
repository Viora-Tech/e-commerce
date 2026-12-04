'use client'

import { type InvoiceSettings, InvoiceSettingsSchema } from '@commerce/invoices'
import { useState } from 'react'
import { toast } from 'sonner'
import { gstInvoicesContent } from '@/data/gst-invoices'
import { useCopy } from '@/hooks/use-copy'
import { useLoad } from '@/hooks/use-load'
import { api } from '@/lib/api-client'
import { errorText } from '@/lib/api-errors'
import { issuesByPath, type MediaRef } from './types'

export type LoadedSettings = {
  settings: InvoiceSettings
  storeName: string
  logo: MediaRef
  signature: MediaRef
}

export function validateSettings(settings: InvoiceSettings): Record<string, string> {
  const r = InvoiceSettingsSchema.safeParse(settings)
  return r.success ? {} : issuesByPath(r.error.issues)
}

/**
 * The GST invoices settings object, loaded once per page: the Settings home reads it for its
 * card summaries, and each sub-page edits it and saves the whole object (one save bar, as the
 * single-page editor did).
 */
export function useGstSettings() {
  const copy = useCopy(gstInvoicesContent.settings)
  const [form, setForm] = useState<LoadedSettings | null>(null)
  const [saved, setSaved] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)

  const { failed, retry } = useLoad(async () => {
    const r = await api.gstInvoices.settings.get()
    const loaded: LoadedSettings = {
      settings: r.settings,
      storeName: r.storeName,
      logo:
        r.settings.logoMediaId && r.media.logo
          ? { id: r.settings.logoMediaId, url: r.media.logo }
          : null,
      signature:
        r.settings.signatureMediaId && r.media.signature
          ? { id: r.settings.signatureMediaId, url: r.media.signature }
          : null,
    }
    setForm(loaded)
    setSaved(JSON.stringify(loaded))
    return r
  })

  const setSettings = (settings: InvoiceSettings) => setForm((f) => (f ? { ...f, settings } : f))

  const setMedia = (slot: 'logo' | 'signature', media: MediaRef) => {
    setForm((f) => {
      if (!f) return f
      const key = slot === 'logo' ? 'logoMediaId' : 'signatureMediaId'
      return { ...f, [slot]: media, settings: { ...f.settings, [key]: media?.id ?? null } }
    })
  }

  const save = async () => {
    if (!form || Object.keys(validateSettings(form.settings)).length) return
    setBusy(true)
    try {
      const settings = await api.gstInvoices.settings.save(form.settings)
      const next = { ...form, settings }
      setForm(next)
      setSaved(JSON.stringify(next))
      toast.success(copy.saved)
    } catch (err) {
      toast.error(errorText(err, copy.failed))
    } finally {
      setBusy(false)
    }
  }

  const discard = () => {
    if (saved) setForm(JSON.parse(saved) as LoadedSettings)
  }

  const dirty = form !== null && saved !== null && JSON.stringify(form) !== saved

  return { form, failed, retry, busy, dirty, setSettings, setMedia, save, discard }
}
