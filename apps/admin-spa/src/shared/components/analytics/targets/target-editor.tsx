'use client'

import type { AnalyticsTargetView } from '@commerce/api'
import {
  monthPeriod,
  type TargetStatus,
  targetDaysLeft,
  targetProgress,
  targetStatus,
} from '@commerce/core/home-metrics'
import { X } from '@commerce/ui/icons'
import { Button } from '@commerce/ui/shadcn/button'
import { Label } from '@commerce/ui/shadcn/label'
import { Switch } from '@commerce/ui/shadcn/switch'
import { useEffect, useState } from 'react'
import { createPortal } from 'react-dom'
import { toast } from 'sonner'
import { analyticsTargetsContent } from '@/data/analytics-targets'
import { useCopy, useFormat } from '@/hooks/use-copy'
import { api } from '@/lib/api-client'
import { errorText } from '@/lib/api-errors'
import { istToday } from '@/lib/home-range'
import { DASH_CARD } from '../analytics-styles'
import TargetCard from './target-card'
import TargetEditorFields from './target-editor-fields'
import {
  amountToValue,
  formatTargetValue,
  monthKey,
  monthShort,
  periodLabel,
  valueToAmount,
} from './target-format'
import type { TargetDraft, TargetEditorSeed } from './target-types'

type TargetEditorProps = {
  seed: TargetEditorSeed
  onClose: () => void
  onSaved: (target: AnalyticsTargetView) => void
}

/** The page's opening state: a saved target as it is, or a new one for this month. */
function draftOf(seed: TargetEditorSeed, name: (month: string) => string): TargetDraft {
  if (seed.kind === 'edit') {
    const t = seed.target
    return {
      metric: t.metric,
      amount: valueToAmount(t.metric, t.targetValue),
      month: monthKey(t.period),
      name: t.name,
      named: true,
      onDashboard: t.onDashboard,
    }
  }
  const month = seed.month ?? istToday().slice(0, 7)
  return {
    metric: seed.metric ?? null,
    amount: seed.metric && seed.targetValue ? valueToAmount(seed.metric, seed.targetValue) : '',
    month,
    name: name(month),
    named: false,
    onDashboard: true,
  }
}

/**
 * Shopify's Create target: a full-page layer with × and the title, the save bar ("Unsaved
 * changes · Discard · Save to dashboard"), the fields card on the left and the Preview card on
 * the right with its "Add to dashboard" switch. Editing a saved target uses the same page.
 */
export default function TargetEditor({ seed, onClose, onSaved }: TargetEditorProps) {
  // Hooks
  const copy = useCopy(analyticsTargetsContent)
  const fmt = useFormat()
  const [initial] = useState(() =>
    draftOf(seed, (month) => copy.defaultName(monthShort(fmt, month))),
  )
  const [draft, setDraft] = useState(initial)
  const [tried, setTried] = useState(false)
  const [saving, setSaving] = useState(false)

  /* Esc leaves an untouched page; with changes it stays, so a menu's Esc never loses them. */
  useEffect(() => {
    if (JSON.stringify(draft) !== JSON.stringify(initial)) return
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !e.defaultPrevented) onClose()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [onClose, draft, initial])

  // Helpers
  const defaultName = (month: string) => copy.defaultName(monthShort(fmt, month))

  // Event handlers
  const handleChange = (patch: Partial<TargetDraft>) => {
    setDraft((d) => {
      const next = { ...d, ...patch }
      if (patch.month && !next.named) next.name = defaultName(patch.month)
      return next
    })
  }

  const handleSave = async () => {
    setTried(true)
    if (!draft.metric || value <= 0 || !draft.name.trim()) return
    setSaving(true)
    const input = {
      name: draft.name.trim(),
      metric: draft.metric,
      targetValue: value,
      period,
      onDashboard: draft.onDashboard,
    }
    try {
      const saved =
        seed.kind === 'edit'
          ? await api.analytics.targets.update({ id: seed.target.id, ...input })
          : await api.analytics.targets.create(input)
      toast.success(copy.saved)
      onSaved(saved)
    } catch (err) {
      toast.error(errorText(err, copy.saveFailed))
      setSaving(false)
    }
  }

  // Render logic
  const value = amountToValue(draft.metric, draft.amount)
  const period = monthPeriod(`${draft.month}-01`)
  const errors = {
    metric: tried && !draft.metric,
    amount: tried && value <= 0,
    name: tried && !draft.name.trim(),
  }
  const dirty = JSON.stringify(draft) !== JSON.stringify(initial)
  const today = istToday()
  /* A saved target keeps its figure while its metric and month stay; anything new is a Draft. */
  const saved =
    seed.kind === 'edit' &&
    seed.target.metric === draft.metric &&
    monthKey(seed.target.period) === draft.month
      ? seed.target
      : null
  const status: TargetStatus =
    saved && draft.metric
      ? targetStatus({ metric: draft.metric, value: saved.current, target: value, period, today })
      : 'draft'
  const progress = saved ? targetProgress(saved.current, value) : null

  return createPortal(
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="target-editor-title"
      className="fixed inset-0 z-40 flex flex-col overflow-y-auto bg-background"
    >
      <div className="sticky top-0 z-10 flex min-h-12 flex-wrap items-center gap-2 border-b bg-card px-4 py-2 md:px-6">
        <Button variant="ghost" size="icon-sm" aria-label={copy.close} onClick={onClose}>
          <X aria-hidden="true" />
        </Button>
        <h1 id="target-editor-title" className="text-body font-semibold text-ink-strong">
          {seed.kind === 'edit' ? copy.editTarget : copy.createTarget}
        </h1>
        <div className="ml-auto flex items-center gap-2">
          {dirty ? (
            <span className="hidden text-caption text-muted-foreground sm:inline">
              {copy.unsaved}
            </span>
          ) : null}
          <Button variant="outline" size="sm" onClick={onClose} disabled={saving}>
            {copy.discard}
          </Button>
          <Button size="sm" onClick={handleSave} loading={saving}>
            {seed.kind === 'edit' ? copy.save : copy.saveToDashboard}
          </Button>
        </div>
      </div>
      <div className="mx-auto grid w-full max-w-[62rem] grid-cols-1 gap-4 px-4 py-6 md:grid-cols-[minmax(0,1fr)_minmax(0,1fr)] md:px-6">
        <TargetEditorFields draft={draft} onChange={handleChange} errors={errors} />
        <div className={DASH_CARD}>
          <div className="flex items-center justify-between gap-2">
            <span className="text-body font-semibold text-ink-strong">{copy.preview}</span>
            <div className="flex items-center gap-2">
              <Label htmlFor="target-on-dashboard" className="text-caption font-normal">
                {copy.addToDashboard}
              </Label>
              <Switch
                id="target-on-dashboard"
                checked={draft.onDashboard}
                onCheckedChange={(on) => handleChange({ onDashboard: on })}
              />
            </div>
          </div>
          <TargetCard
            className="border-dashed shadow-none"
            name={draft.name.trim() || defaultName(draft.month)}
            status={status}
            progress={progress}
            current={
              saved && draft.metric ? formatTargetValue(fmt, draft.metric, saved.current) : null
            }
            target={draft.metric && value > 0 ? formatTargetValue(fmt, draft.metric, value) : '—'}
            period={periodLabel(fmt, period)}
            daysLeft={targetDaysLeft(period, today)}
          />
        </div>
      </div>
    </div>,
    document.body,
  )
}
