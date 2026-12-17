import { blocksKitContent as copy } from '../../data/blocks-kit'
import { cx } from '../../slot-types'
import { BK, INPUT } from '../blocks-theme/blocks-theme-styles'
import { FORM_SOFT } from './form-styles'

export type KitFormFieldProps = {
  id?: string | undefined
  label: string
  /** What it asks for: the four the store's inbox knows, or anything else (saved by its label). */
  kind: 'name' | 'email' | 'phone' | 'message' | 'other'
  /** For `other`: a line, a box, or a choice from `options` (one per line). */
  input: 'text' | 'textarea' | 'select' | 'fixed'
  options: string
  placeholder: string
  required: boolean
  /** The name its answer is saved under, when that is not its label. */
  savedAs?: string | undefined
  /** A small line under the field. */
  help?: string | undefined
  /** In a soft form: two of these share a line. */
  half?: boolean | undefined
  /** A choice starts on its first answer rather than on none. */
  firstChosen?: boolean | undefined
  editing?: boolean | undefined
}

const NAMES = { name: 'name', email: 'email', phone: 'phone', message: 'body' } as const
const TYPES = {
  name: 'text',
  email: 'email',
  phone: 'tel',
  message: 'text',
  other: 'text',
} as const
const AUTO = { name: 'name', email: 'email', phone: 'tel', message: 'off', other: 'off' } as const

/** The field's post name: `contact[email]` and so on, or `contact[<label>]` for anything else. */
export const fieldName = (kind: KitFormFieldProps['kind'], label: string) =>
  `contact[${kind === 'other' ? label.replace(/[[\]]/g, '').trim().slice(0, 60) || 'field' : NAMES[kind]}]`

/** One field of a kit form: its label and an input, box or choice, on the theme's tokens. */
export default function KitFormField({
  id,
  label,
  kind,
  input,
  options,
  placeholder,
  required,
  savedAs,
  help,
  half,
  firstChosen,
  editing,
}: KitFormFieldProps) {
  // Render logic
  const name = fieldName(kind, savedAs?.trim() || label)
  const uid = `${id ?? name}-input`
  const shape = kind === 'message' ? 'textarea' : kind === 'other' ? input : 'text'
  const describedBy = help ? `${uid}-help` : undefined
  const common = {
    id: uid,
    name,
    required,
    placeholder: placeholder || undefined,
    'aria-describedby': describedBy,
  }
  const field = cx(INPUT, BK.focus, FORM_SOFT.input)
  const choices = options
    .split('\n')
    .map((o) => o.trim())
    .filter(Boolean)

  // Early returns
  if (shape === 'fixed')
    return (
      <div data-block-id={id} className={editing ? `text-xs ${BK.muted}` : 'hidden'}>
        <input type="hidden" name={name} value={choices[0] ?? ''} />
        {editing ? copy.form.fixed(label, choices[0] ?? '') : null}
      </div>
    )

  return (
    <div
      data-block-id={id}
      className={`flex flex-col gap-1.5 ${FORM_SOFT.gap} ${half ? FORM_SOFT.half : FORM_SOFT.whole}`}
    >
      <label htmlFor={uid} className={`text-sm ${BK.body} ${FORM_SOFT.label}`}>
        {label}
        {required ? <span className={`${BK.muted} ${FORM_SOFT.mark}`}> *</span> : null}
      </label>
      {shape === 'textarea' ? (
        <textarea {...common} rows={4} className={cx(field, 'h-auto py-2', FORM_SOFT.box)} />
      ) : shape === 'select' ? (
        <select
          {...common}
          defaultValue={firstChosen ? choices[0] : ''}
          className={cx(field, FORM_SOFT.select)}
        >
          {firstChosen ? null : (
            <option value="" disabled>
              {placeholder || label}
            </option>
          )}
          {choices.map((c) => (
            <option key={c} value={c}>
              {c}
            </option>
          ))}
        </select>
      ) : (
        <input {...common} type={TYPES[kind]} autoComplete={AUTO[kind]} className={field} />
      )}
      {help ? (
        <p id={describedBy} className={`m-0 text-xs ${BK.muted}`}>
          {help}
        </p>
      ) : null}
    </div>
  )
}
