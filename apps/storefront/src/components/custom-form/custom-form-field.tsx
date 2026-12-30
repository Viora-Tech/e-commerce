'use client'

import { type CustomFormField as Field, fileLimits } from '@commerce/plugin-forms/types'
import { cn } from '@commerce/ui/lib/utils'
import { NativeSelect, NativeSelectOption } from '@commerce/ui/shadcn/native-select'
import { customFormContent } from '@/data/custom-form'
import {
  CK_BUTTON_SECONDARY,
  CK_INPUT,
  CK_INPUT_HEIGHT,
  CK_LABEL,
  CK_LINK,
} from '@/lib/checkout-classes'
import { fileSizeLabel } from '@/lib/claim-file-rules'

type CustomFormFieldProps = {
  field: Field
  value: string
  files: File[]
  error: string | null
  onValue: (value: string) => void
  onFiles: (files: File[]) => void
}

/** The dropdown: the box styles go on the inner select (the wrapper only sizes it), like Returns. */
const SELECT =
  'w-full *:data-[slot=native-select]:h-13 *:data-[slot=native-select]:rounded-ck *:data-[slot=native-select]:border-ck-line *:data-[slot=native-select]:bg-ck-field *:data-[slot=native-select]:px-3.5 *:data-[slot=native-select]:text-[1rem] *:data-[slot=native-select]:text-ck-ink *:data-[slot=native-select]:shadow-none *:data-[slot=native-select]:hover:border-ck-muted/50 *:data-[slot=native-select]:focus-visible:border-ck-accent-lift *:data-[slot=native-select]:focus-visible:ring-0 *:data-[slot=native-select]:aria-invalid:border-ck-danger *:data-[slot=native-select-icon]:text-ck-muted lg:*:data-[slot=native-select]:text-[0.9375rem]'

const INPUT_TYPE = { email: 'email', phone: 'tel', url: 'url', text: 'text' } as const
const AUTOCOMPLETE = { email: 'email', phone: 'tel', url: 'url', text: undefined } as const

/** One question of a built form: its label, the right control for its type, help and error. */
export default function CustomFormField({
  field,
  value,
  files,
  error,
  onValue,
  onFiles,
}: CustomFormFieldProps) {
  // Render logic
  const copy = customFormContent
  const id = `cf-${field.key}`
  const limit = fileLimits(field)
  const hint = field.help ?? (field.type === 'file' ? copy.fileRules(limit.files, limit.mb) : null)
  const describedBy = [hint ? `${id}-hint` : '', error ? `${id}-error` : ''].join(' ').trim()
  const common = {
    id,
    name: field.key,
    'aria-invalid': error ? true : undefined,
    'aria-describedby': describedBy || undefined,
    required: field.required === true,
  }

  // An agreement and a signature have their own parts (custom-form-agreement / -signature).
  if (field.type === 'agreement' || field.type === 'signature') return null

  return (
    <div className="flex flex-col gap-1.5">
      <label htmlFor={id} className={CK_LABEL}>
        {field.label}
        {field.required ? (
          <span aria-hidden="true" className="text-ck-danger">
            {' *'}
          </span>
        ) : null}
      </label>
      {field.type === 'textarea' ? (
        <textarea
          {...common}
          rows={4}
          maxLength={5000}
          placeholder={field.placeholder}
          value={value}
          onChange={(e) => onValue(e.target.value)}
          className={cn(CK_INPUT, 'min-h-28 py-3')}
        />
      ) : field.type === 'select' ? (
        <NativeSelect
          {...common}
          value={value}
          onChange={(e) => onValue(e.target.value)}
          className={SELECT}
        >
          <NativeSelectOption value="">{copy.choose}</NativeSelectOption>
          {(field.options ?? []).map((o) => (
            <NativeSelectOption key={o} value={o}>
              {o}
            </NativeSelectOption>
          ))}
        </NativeSelect>
      ) : field.type === 'file' ? (
        <div className="flex flex-col gap-2">
          <label htmlFor={id} className={cn(CK_BUTTON_SECONDARY, 'w-fit cursor-pointer')}>
            {copy.addFiles}
          </label>
          <input
            {...common}
            required={field.required === true && files.length === 0}
            type="file"
            multiple={limit.files > 1}
            accept="application/pdf,image/jpeg,image/png"
            className="sr-only"
            onChange={(e) => {
              onFiles([...files, ...Array.from(e.target.files ?? [])].slice(0, limit.files))
              e.target.value = ''
            }}
          />
          {files.length > 0 ? (
            <ul className="flex flex-col gap-1">
              {files.map((f, i) => (
                <li
                  key={`${f.name}-${f.size}-${f.lastModified}`}
                  className="flex items-center justify-between gap-3 rounded-ck border border-ck-line bg-ck-field px-3 py-2 text-[0.875rem]"
                >
                  <span className="min-w-0 truncate">
                    {f.name}
                    <span className="text-ck-muted"> · {fileSizeLabel(f.size)}</span>
                  </span>
                  <button
                    type="button"
                    className={CK_LINK}
                    onClick={() => onFiles(files.filter((_, n) => n !== i))}
                  >
                    {copy.removeFile}
                  </button>
                </li>
              ))}
            </ul>
          ) : null}
        </div>
      ) : (
        <input
          {...common}
          type={INPUT_TYPE[field.type]}
          autoComplete={AUTOCOMPLETE[field.type]}
          maxLength={500}
          placeholder={field.placeholder}
          value={value}
          onChange={(e) => onValue(e.target.value)}
          className={cn(CK_INPUT, CK_INPUT_HEIGHT)}
        />
      )}
      {hint ? (
        <p id={`${id}-hint`} className="text-[0.8125rem] text-ck-muted">
          {hint}
        </p>
      ) : null}
      {error ? (
        <p id={`${id}-error`} className="text-[0.8125rem] text-ck-danger">
          {error}
        </p>
      ) : null}
    </div>
  )
}
