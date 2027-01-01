'use client'

import { FORM_LIMITS } from '@commerce/plugin-forms/types'
import { Button } from '@commerce/ui/shadcn/button'
import EmptyState from '@/components/layout/empty-state'
import SortableStack from '@/components/layout/sortable-stack'
import SettingsCard from '@/components/settings/settings-card'
import { reorderLabels } from '@/data/common'
import { formsContent } from '@/data/forms'
import { useCopy } from '@/hooks/use-copy'
import { type DraftField, newField } from './form-draft'
import FormFieldRow from './form-field-row'

type FormFieldsCardProps = {
  fields: DraftField[]
  onChange: (fields: DraftField[]) => void
}

/** Form › Fields: the questions in order, dragged by their handle; up to 40. */
export default function FormFieldsCard({ fields, onChange }: FormFieldsCardProps) {
  // Hooks
  const copy = useCopy(formsContent.builder.fields)
  const sortLabels = useCopy(reorderLabels)

  // Event handlers
  const handleField = (next: DraftField) =>
    onChange(fields.map((f) => (f.id === next.id ? next : f)))
  const handleRemove = (id: string) => onChange(fields.filter((f) => f.id !== id))

  // Render logic
  return (
    <SettingsCard title={copy.title} description={copy.description}>
      {fields.length === 0 ? <EmptyState variant="inline" body={copy.empty} /> : null}
      <SortableStack
        items={fields}
        onReorder={onChange}
        getTitle={(f) => f.label || copy.untitled}
        labels={sortLabels}
        className="flex w-full flex-col gap-3"
        renderItem={(f, { handle }) => (
          <FormFieldRow
            field={f}
            handle={handle}
            onChange={handleField}
            onRemove={() => handleRemove(f.id)}
          />
        )}
      />
      {fields.length < FORM_LIMITS.fields ? (
        <div>
          <Button variant="outline" onClick={() => onChange([...fields, newField()])}>
            {copy.add}
          </Button>
        </div>
      ) : null}
    </SettingsCard>
  )
}
