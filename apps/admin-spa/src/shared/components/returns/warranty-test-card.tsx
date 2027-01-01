'use client'

import { WARRANTY_TEST_RESULTS, type WarrantyTestResult } from '@commerce/core/returns'
import { CheckIcon } from '@commerce/ui/icons'
import { Button } from '@commerce/ui/shadcn/button'
import { Field, FieldLabel } from '@commerce/ui/shadcn/field'
import { Textarea } from '@commerce/ui/shadcn/textarea'
import { useState } from 'react'
import ChoiceCard from '@/components/layout/choice-card'
import DataCard from '@/components/layout/data-card'
import KeyValueList from '@/components/layout/key-value-list'
import StatusChip from '@/components/layout/status-chip'
import { warrantyDetailContent } from '@/data/warranty-claims'
import { useCopy, useFormat } from '@/hooks/use-copy'
import { api } from '@/lib/api-client'
import type { ReturnDetail } from './return-types'
import { useReturnAction } from './use-return-action'

type WarrantyTestCardProps = {
  detail: ReturnDetail
  /** Still open: the result can be saved or changed. */
  open: boolean
  onChanged: () => void
}

/** What staff found when they tested the item; the choices for the customer follow from it. */
export default function WarrantyTestCard({ detail: r, open, onChanged }: WarrantyTestCardProps) {
  // Hooks
  const { test: copy } = useCopy(warrantyDetailContent)
  const fmt = useFormat()
  const [editing, setEditing] = useState(false)
  const [result, setResult] = useState<WarrantyTestResult | null>(r.testResult)
  const [note, setNote] = useState(r.testNote ?? '')
  const { busy, act } = useReturnAction(() => {
    setEditing(false)
    onChanged()
  })

  // Event handlers
  const handleSave = () =>
    act(async () => {
      if (result) await api.aftercare.saveTest({ id: r.id, result, note: note.trim() || null })
      return copy.saved
    })

  // Early returns
  if (r.testResult && !editing) {
    return (
      <DataCard
        title={
          <>
            {copy.title}
            <StatusChip tone={r.testResult === 'fault' ? 'attention' : 'neutral'}>
              {copy.options[r.testResult].label}
            </StatusChip>
          </>
        }
        action={
          open ? (
            <Button variant="ghost" onClick={() => setEditing(true)}>
              {copy.change}
            </Button>
          ) : undefined
        }
      >
        <KeyValueList
          rows={[
            { label: copy.testedOn, value: r.testedAt ? fmt.when(r.testedAt) : '' },
            { label: copy.saw, value: r.testNote, hidden: !r.testNote },
          ]}
        />
      </DataCard>
    )
  }
  if (!open) return null

  // Render logic
  return (
    <DataCard
      title={copy.title}
      subtitle={copy.body}
      className="border-ink-strong"
      bodyClassName="flex flex-col gap-4"
    >
      <div className="grid gap-2.5 sm:grid-cols-3">
        {WARRANTY_TEST_RESULTS.map((key) => (
          <ChoiceCard
            key={key}
            layout="row"
            showCheck
            label={copy.options[key].label}
            description={copy.options[key].hint}
            selected={result === key}
            onSelect={() => setResult(key)}
          />
        ))}
      </div>
      <Field>
        <FieldLabel htmlFor="warranty-test-note">{copy.note}</FieldLabel>
        <Textarea
          id="warranty-test-note"
          rows={3}
          maxLength={1000}
          value={note}
          onChange={(e) => setNote(e.target.value)}
        />
      </Field>
      <div className="flex justify-end">
        <Button loading={busy} disabled={!result} onClick={handleSave}>
          <CheckIcon aria-hidden="true" />
          {copy.save}
        </Button>
      </div>
    </DataCard>
  )
}
