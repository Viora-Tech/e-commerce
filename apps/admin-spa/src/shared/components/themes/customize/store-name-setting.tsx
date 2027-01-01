'use client'

import { Input } from '@commerce/ui/shadcn/input'
import { Skeleton } from '@commerce/ui/shadcn/skeleton'
import { useState } from 'react'
import { toast } from 'sonner'
import { customizeStoreSettingsContent } from '@/data/customize-store-settings'
import { useCopy } from '@/hooks/use-copy'
import { useLoad } from '@/hooks/use-load'
import { api } from '@/lib/api-client'
import { errorText } from '@/lib/api-errors'
import { FIELD_INPUT } from '@/lib/customize-field-styles'
import FieldFrame from './field-frame'
import StoreSettingFailed from './store-setting-failed'
import StoreSettingSave from './store-setting-save'

type StoreDetails = NonNullable<Awaited<ReturnType<typeof api.store.getGeneral>>>

/** The store's name (Settings › Store details) in the Store settings accordion. */
export default function StoreNameSetting() {
  // Hooks
  const copy = useCopy(customizeStoreSettingsContent)
  const [saved, setSaved] = useState<StoreDetails | null>(null)
  const [name, setName] = useState('')
  const [busy, setBusy] = useState(false)
  const { failed, retry } = useLoad(async () => {
    const store = await api.store.getGeneral()
    setSaved(store)
    setName(store?.name ?? '')
    return store
  })

  // Event handlers
  const handleSave = async () => {
    setBusy(true)
    try {
      // Read again first: the save sends every store detail, and Settings may have changed since.
      const now = await api.store.getGeneral()
      if (!now) throw new Error(copy.failed)
      // Tax fields belong to Settings › Taxes & GST; leaving them out keeps that page's values.
      const { currency: _c, gstin: _g, gstRatePercent: _r, ...details } = now
      const next = await api.store.updateGeneral({ ...details, name: name.trim() })
      if (!next) throw new Error(copy.failed)
      setSaved(next)
      setName(next.name)
      toast.success(copy.saved)
    } catch (err) {
      toast.error(errorText(err, copy.failed))
    } finally {
      setBusy(false)
    }
  }

  // Early returns
  if (failed) return <StoreSettingFailed onRetry={retry} />
  if (!saved) return <Skeleton aria-busy className="h-16 rounded-[0.625rem]" />

  // Render logic
  const empty = name.trim() === ''
  return (
    <>
      <FieldFrame label={copy.name.label} htmlFor="store-setting-name">
        <Input
          id="store-setting-name"
          value={name}
          maxLength={120}
          onChange={(e) => setName(e.target.value)}
          aria-invalid={empty || undefined}
          aria-describedby={empty ? 'store-setting-name-error' : undefined}
          className={FIELD_INPUT}
        />
        {empty ? (
          <p id="store-setting-name-error" className="text-xs text-danger">
            {copy.name.required}
          </p>
        ) : null}
      </FieldFrame>
      <StoreSettingSave
        dirty={name !== saved.name}
        busy={busy}
        invalid={empty}
        onDiscard={() => setName(saved.name)}
        onSave={() => void handleSave()}
      />
    </>
  )
}
