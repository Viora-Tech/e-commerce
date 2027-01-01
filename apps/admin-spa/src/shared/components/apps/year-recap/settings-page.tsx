'use client'

import type { YearRecapSettings } from '@commerce/core/recap'
import { Badge } from '@commerce/ui/shadcn/badge'
import { Button } from '@commerce/ui/shadcn/button'
import { useState } from 'react'
import { toast } from 'sonner'
import LoadFailedState from '@/components/apps/shared/load-failed-state'
import DataCardSkeleton from '@/components/layout/data-card-skeleton'
import LeaveGuard from '@/components/layout/leave-guard'
import PageHeader from '@/components/layout/page-header'
import { yearRecapContent } from '@/data/year-recap'
import { useCopy } from '@/hooks/use-copy'
import { useLoad } from '@/hooks/use-load'
import { api } from '@/lib/api-client'
import { errorText } from '@/lib/api-errors'
import GiftCard from './gift-card'
import PreviewCard from './preview-card'
import SendCard from './send-card'
import SlidesCard from './slides-card'
import TurnOnCard from './turn-on-card'

/**
 * The Year recap app's one page (Figma "Year recap 2026", 1452:14366): turn on, preview, the
 * thank-you code, slides and Send. Off by default; no code is made until a send goes out.
 */
export default function YearRecapSettingsPage() {
  // Hooks
  const copy = useCopy(yearRecapContent)
  const { data, failed, retry, setData } = useLoad(() => api.yearRecap.state(), [])
  const [edited, setEdited] = useState<YearRecapSettings | null>(null)
  const [saving, setSaving] = useState(false)
  const [version, setVersion] = useState(0)
  const [previewUrl, setPreviewUrl] = useState<string | null>(null)

  // Event handlers
  const handleSave = async () => {
    if (!edited) return
    setSaving(true)
    try {
      await api.yearRecap.saveSettings(edited)
      setData(await api.yearRecap.state())
      setEdited(null)
      setVersion((v) => v + 1)
      toast.success(copy.saved)
    } catch (err) {
      toast.error(errorText(err, copy.failed))
    } finally {
      setSaving(false)
    }
  }
  const handleReload = async () => setData(await api.yearRecap.state())
  const handlePatch = (p: Partial<YearRecapSettings>) =>
    setEdited((cur) => {
      const base = cur ?? data?.settings
      return base ? { ...base, ...p } : cur
    })

  // Render logic
  const value = edited ?? data?.settings ?? null
  const dirty = edited !== null && JSON.stringify(edited) !== JSON.stringify(data?.settings)
  const status = data?.status
  const badge =
    status && status.queued > 0
      ? copy.sending
      : status && status.sent > 0
        ? copy.sentBadge
        : copy.draft
  return (
    <div className="mx-auto flex w-full max-w-[64rem] flex-col gap-6">
      <LeaveGuard when={dirty && !saving} />
      <PageHeader
        title={copy.title(value?.year ?? new Date().getFullYear())}
        summary={copy.summary}
        badges={data ? <Badge variant="secondary">{badge}</Badge> : null}
        actions={
          previewUrl ? (
            <Button
              variant="outline"
              nativeButton={false}
              render={<a href={previewUrl} target="_blank" rel="noreferrer" />}
            >
              {copy.openPreview}
            </Button>
          ) : null
        }
        save={value ? { dirty, saving, onSave: handleSave, label: copy.save } : undefined}
      />
      {failed ? (
        <LoadFailedState size="page" heading={copy.loadFailed} failed={failed} onRetry={retry} />
      ) : value && data ? (
        <>
          <TurnOnCard value={value} onChange={handlePatch} />
          <PreviewCard version={version} onUrl={setPreviewUrl} />
          <GiftCard value={value} onChange={handlePatch} />
          <SlidesCard value={value} onChange={handlePatch} />
          <SendCard
            value={value}
            onChange={handlePatch}
            counts={data.counts}
            problems={data.problems}
            status={data.status}
            dirty={dirty}
            onSent={handleReload}
          />
        </>
      ) : (
        <DataCardSkeleton fields={3} lines={3} />
      )}
    </div>
  )
}
