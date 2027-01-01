'use client'

import {
  type FieldType,
  FORM_FIELD_TYPES,
  FORM_LIMITS,
  fileLimits,
} from '@commerce/plugin-forms/types'
import { Trash2 } from '@commerce/ui/icons'
import { Button } from '@commerce/ui/shadcn/button'
import { Input } from '@commerce/ui/shadcn/input'
import { Label } from '@commerce/ui/shadcn/label'
import { Switch } from '@commerce/ui/shadcn/switch'
import { Textarea } from '@commerce/ui/shadcn/textarea'
import type { ReactNode } from 'react'
import ChoiceSelect from '@/components/apps/shared/choice-select'
import { formsContent } from '@/data/forms'
import { useCopy } from '@/hooks/use-copy'
import { type DraftField, withLabel } from './form-draft'

type FormFieldRowProps = {
  field: DraftField
  handle: ReactNode
  onChange: (field: DraftField) => void
  onRemove: () => void
}

const splitOptions = (text: string) =>
  text
    .split(',')
    .map((o) => o.trim())
    .filter(Boolean)
    .slice(0, 30)

/** A typed whole number from 1 to `max`, or unset (the default) when the box is cleared. */
const wholeOrUnset = (text: string, max: number): number | undefined => {
  const n = Number.parseInt(text, 10)
  return Number.isFinite(n) ? Math.min(max, Math.max(1, n)) : undefined
}

/** One field of the builder: label, type, required, key, and placeholder, help or choices. */
export default function FormFieldRow({ field, handle, onChange, onRemove }: FormFieldRowProps) {
  // Hooks
  const copy = useCopy(formsContent.builder.fields)

  // Render logic
  const id = `form-field-${field.id}`
  const limit = fileLimits(field)
  const typed = field.type !== 'file' && field.type !== 'select' && field.type !== 'agreement'
  const agreement = field.type === 'agreement'

  return (
    <div className="flex flex-col gap-3 rounded-lg border border-hairline bg-card p-3">
      <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
        {handle}
        <Input
          aria-label={copy.label}
          placeholder={copy.labelPlaceholder}
          value={field.label}
          maxLength={120}
          onChange={(e) => onChange(withLabel(field, e.target.value))}
          className="flex-1"
        />
        <ChoiceSelect
          aria-label={copy.type}
          value={field.type}
          options={FORM_FIELD_TYPES.map((t) => ({ value: t, label: copy.types[t] }))}
          onChange={(type: FieldType) => onChange({ ...field, type })}
          className="sm:w-40"
        />
        <div className="flex items-center gap-2">
          <Switch
            id={`${id}-required`}
            checked={field.required === true}
            onCheckedChange={(required) => onChange({ ...field, required })}
          />
          <Label htmlFor={`${id}-required`} className="text-body font-normal">
            {copy.required}
          </Label>
        </div>
        <Button variant="ghost" size="icon" aria-label={copy.remove} onClick={onRemove}>
          <Trash2 className="size-4" aria-hidden="true" />
        </Button>
      </div>
      <div className="grid gap-3 sm:grid-cols-2">
        <div className="flex flex-col gap-1.5">
          <Label htmlFor={`${id}-key`} className="text-caption text-muted-foreground">
            {copy.key}
          </Label>
          <Input
            id={`${id}-key`}
            className="font-mono"
            value={field.key}
            maxLength={50}
            disabled={field.saved}
            onChange={(e) => onChange({ ...field, key: e.target.value, keyEdited: true })}
          />
        </div>
        {typed ? (
          <div className="flex flex-col gap-1.5">
            <Label htmlFor={`${id}-placeholder`} className="text-caption text-muted-foreground">
              {field.type === 'signature' ? copy.namePlaceholder : copy.placeholder}
            </Label>
            <Input
              id={`${id}-placeholder`}
              value={field.placeholder ?? ''}
              maxLength={200}
              onChange={(e) => onChange({ ...field, placeholder: e.target.value })}
            />
          </div>
        ) : null}
        {field.type === 'select' ? (
          <div className="flex flex-col gap-1.5">
            <Label htmlFor={`${id}-options`} className="text-caption text-muted-foreground">
              {copy.options}
            </Label>
            <Input
              id={`${id}-options`}
              placeholder={copy.optionsPlaceholder}
              defaultValue={(field.options ?? []).join(', ')}
              onBlur={(e) => onChange({ ...field, options: splitOptions(e.target.value) })}
            />
          </div>
        ) : null}
        {field.type === 'file' ? (
          <>
            <div className="flex flex-col gap-1.5">
              <Label htmlFor={`${id}-max-files`} className="text-caption text-muted-foreground">
                {copy.maxFiles}
              </Label>
              <Input
                id={`${id}-max-files`}
                type="number"
                inputMode="numeric"
                min={1}
                max={FORM_LIMITS.maxFilesPerField}
                value={field.maxFiles ?? limit.files}
                aria-describedby={`${id}-max-files-help`}
                onChange={(e) =>
                  onChange({
                    ...field,
                    maxFiles: wholeOrUnset(e.target.value, FORM_LIMITS.maxFilesPerField),
                  })
                }
              />
              <p id={`${id}-max-files-help`} className="text-caption text-muted-foreground">
                {copy.maxFilesHelp}
              </p>
            </div>
            <div className="flex flex-col gap-1.5">
              <Label htmlFor={`${id}-max-mb`} className="text-caption text-muted-foreground">
                {copy.maxFileMb}
              </Label>
              <Input
                id={`${id}-max-mb`}
                type="number"
                inputMode="numeric"
                min={1}
                max={FORM_LIMITS.maxFileMb}
                value={field.maxFileMb ?? limit.mb}
                aria-describedby={`${id}-max-mb-help`}
                onChange={(e) =>
                  onChange({
                    ...field,
                    maxFileMb: wholeOrUnset(e.target.value, FORM_LIMITS.maxFileMb),
                  })
                }
              />
              <p id={`${id}-max-mb-help`} className="text-caption text-muted-foreground">
                {copy.maxFileMbHelp}
              </p>
            </div>
          </>
        ) : null}
        {agreement ? (
          <div className="flex flex-col gap-1.5 sm:col-span-2">
            <Label htmlFor={`${id}-help`} className="text-caption text-muted-foreground">
              {copy.agreementText}
            </Label>
            <Textarea
              id={`${id}-help`}
              rows={3}
              placeholder={copy.agreementPlaceholder}
              value={field.help ?? ''}
              maxLength={FORM_LIMITS.help}
              aria-describedby={`${id}-help-note`}
              onChange={(e) => onChange({ ...field, help: e.target.value })}
            />
            <p id={`${id}-help-note`} className="text-caption text-muted-foreground">
              {copy.agreementHelp}
            </p>
          </div>
        ) : (
          <div className="flex flex-col gap-1.5 sm:col-span-2">
            <Label htmlFor={`${id}-help`} className="text-caption text-muted-foreground">
              {copy.help}
            </Label>
            <Input
              id={`${id}-help`}
              placeholder={
                field.type === 'file'
                  ? copy.fileNote(limit.files, limit.mb)
                  : field.type === 'signature'
                    ? copy.signatureNote
                    : copy.helpPlaceholder
              }
              value={field.help ?? ''}
              maxLength={300}
              onChange={(e) => onChange({ ...field, help: e.target.value })}
            />
          </div>
        )}
      </div>
    </div>
  )
}
