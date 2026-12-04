'use client'

import {
  financialYear,
  formatSeriesNumber,
  SERIES_KINDS,
  SERIES_RULES,
  type Series,
} from '@commerce/invoices'
import { Plus, Trash2 } from '@commerce/ui/icons'
import { Button } from '@commerce/ui/shadcn/button'
import { Input } from '@commerce/ui/shadcn/input'
import { useEffect, useState } from 'react'
import { gstInvoicesContent } from '@/data/gst-invoices'
import { useCopy } from '@/hooks/use-copy'
import { api } from '@/lib/api-client'
import ChoiceField from './choice-field'
import EditorGroup from './editor-group'
import MoreOptions from './more-options'
import SeriesNextField from './series-next-field'
import TextField from './text-field'
import type { GroupProps } from './types'

const PADS = [3, 4, 5, 6].map((n) => ({ value: String(n), label: String(n) }))
const HSN_DIGITS = [4, 6, 8].map((n) => ({ value: String(n), label: String(n) }))

/** The previous system's last number for this financial year; blank clears it. */
function carriedFrom(value: string, fyStartYear: number): Series['carriedFrom'] {
  const last = value.trim().toUpperCase()
  return last ? { last, fyStartYear } : undefined
}

/** What each saved series prints next; a series missing from it is not saved yet. */
function loadNext(set: (next: Record<string, string>) => void) {
  api.gstInvoices
    .seriesNext()
    .then(set)
    .catch(() => set({}))
}

function newSeries(taken: readonly Series[]): Series {
  let n = taken.length + 1
  while (taken.some((s) => s.id === `series-${n}`)) n++
  return {
    id: `series-${n}`,
    name: 'B2B invoices',
    kind: 'tax_invoice',
    rule: 'b2b',
    pattern: 'B2B/{FY}/',
    pad: 4,
  }
}

/**
 * Numbering series: each prints its own prefix, counts on its own and
 * restarts every 1 April. The first series of a kind whose rule matches an
 * order is used, so list B2B before domestic to give business buyers theirs.
 */
export default function NumberingGroup({ settings, onChange, errors }: GroupProps) {
  // Hooks
  const kinds = useCopy(gstInvoicesContent.kinds)
  const copy = useCopy(gstInvoicesContent.settings.groups.numbering)
  const [next, setNext] = useState<Record<string, string>>({})

  useEffect(() => {
    loadNext(setNext)
  }, [])

  // Helpers
  const setSeries = (series: Series[]) => onChange({ ...settings, series })
  const patch = (i: number, p: Partial<Series>) =>
    setSeries(settings.series.map((s, j) => (j === i ? { ...s, ...p } : s)))

  // Derived
  const kindOptions = SERIES_KINDS.map((k) => ({ value: k, label: kinds[k] }))
  const ruleOptions = SERIES_RULES.map((r) => ({ value: r, label: copy.rules[r] }))

  // Render logic
  const fy = financialYear(new Date())

  return (
    <EditorGroup title={copy.title} body={copy.body}>
      {errors.series ? <p className="text-caption text-destructive">{errors.series}</p> : null}
      <div className="flex flex-col gap-3">
        {settings.series.map((s, i) => (
          <div
            key={s.id}
            className="flex flex-col gap-2 rounded-[0.625rem] border border-border p-3"
          >
            <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
              <Input
                size="lg"
                aria-label={copy.name}
                value={s.name}
                maxLength={40}
                onChange={(e) => patch(i, { name: e.target.value })}
                className="min-w-0 flex-1"
              />
              {/* Document and Used for sit under More options; this line says what they are. */}
              <span className="text-caption text-muted-foreground">
                {kinds[s.kind]} · {copy.rules[s.rule]}
              </span>
            </div>
            <div className="grid items-end gap-2 sm:grid-cols-[1fr_6rem_auto]">
              <TextField
                id={`series-pattern-${s.id}`}
                label={copy.pattern}
                help={copy.patternHelp}
                value={s.pattern}
                maxLength={14}
                onChange={(pattern) => patch(i, { pattern: pattern.toUpperCase() })}
                error={errors[`series.${i}.pattern`]}
              />
              <ChoiceField
                id={`series-pad-${s.id}`}
                label={copy.pad}
                value={String(s.pad)}
                options={PADS}
                onChange={(v) => patch(i, { pad: Number(v) })}
              />
              <Button
                variant="ghost"
                size="icon-sm"
                aria-label={copy.remove}
                onClick={() => setSeries(settings.series.filter((_, j) => j !== i))}
              >
                <Trash2 />
              </Button>
            </div>
            <div className="flex flex-wrap items-end justify-between gap-2">
              <SeriesNextField
                seriesId={s.id}
                saved={s.id in next}
                onSet={() => loadNext(setNext)}
              />
              <p className="font-mono text-caption text-muted-foreground">
                {copy.next(next[s.id] ?? formatSeriesNumber(s, fy, 1))}
              </p>
            </div>
            <MoreOptions defaultOpen={Boolean(errors[`series.${i}.carriedFrom.last`])}>
              <div className="grid gap-2 sm:grid-cols-2">
                <ChoiceField
                  id={`series-kind-${s.id}`}
                  label={copy.kind}
                  value={s.kind}
                  options={kindOptions}
                  onChange={(v) => patch(i, { kind: v as Series['kind'] })}
                />
                <ChoiceField
                  id={`series-rule-${s.id}`}
                  label={copy.rule}
                  value={s.rule}
                  options={ruleOptions}
                  onChange={(v) => patch(i, { rule: v as Series['rule'] })}
                />
              </div>
              <TextField
                id={`series-previous-${s.id}`}
                label={copy.previous}
                help={copy.previousHelp}
                value={s.carriedFrom?.fyStartYear === fy.startYear ? s.carriedFrom.last : ''}
                maxLength={20}
                onChange={(v) => patch(i, { carriedFrom: carriedFrom(v, fy.startYear) })}
                error={errors[`series.${i}.carriedFrom.last`]}
              />
            </MoreOptions>
          </div>
        ))}
      </div>
      <Button
        variant="outline"
        size="sm"
        className="self-start"
        onClick={() => setSeries([newSeries(settings.series), ...settings.series])}
      >
        <Plus />
        {copy.add}
      </Button>
      <div className="grid gap-4 md:grid-cols-2">
        <ChoiceField
          id="gst-hsn-digits"
          label={copy.hsnDigits}
          help={copy.hsnHelp}
          value={String(settings.hsnDigits)}
          options={HSN_DIGITS}
          onChange={(v) => onChange({ ...settings, hsnDigits: Number(v) as 4 | 6 | 8 })}
        />
        <TextField
          id="gst-default-hsn"
          label={copy.defaultHsn}
          help={copy.defaultHsnHelp}
          value={settings.defaultHsn}
          inputMode="numeric"
          maxLength={8}
          onChange={(defaultHsn) => onChange({ ...settings, defaultHsn })}
          error={errors.defaultHsn}
        />
      </div>
    </EditorGroup>
  )
}
