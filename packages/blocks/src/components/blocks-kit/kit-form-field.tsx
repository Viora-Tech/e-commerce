import { cx } from '../../slot-types'
import { BK, INPUT } from '../blocks-theme/blocks-theme-styles'

export type KitFormFieldProps = {
  id?: string | undefined
  label: string
  /** What it asks for: the four the store's inbox knows, or anything else (saved by its label). */
  kind: 'name' | 'email' | 'phone' | 'message' | 'other'
  /** For `other`: a line, a box, or a choice from `options` (one per line). */
  input: 'text' | 'textarea' | 'select'
  options: string
  placeholder: string
  required: boolean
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
}: KitFormFieldProps) {
  // Render logic
  const name = fieldName(kind, label)
  const uid = `${id ?? name}-input`
  const shape = kind === 'message' ? 'textarea' : kind === 'other' ? input : 'text'
  const common = { id: uid, name, required, placeholder: placeholder || undefined }
  const choices = options
    .split('\n')
    .map((o) => o.trim())
    .filter(Boolean)

  return (
    <div data-block-id={id} className="flex flex-col gap-1.5">
      <label htmlFor={uid} className={`text-sm ${BK.body}`}>
        {label}
        {required ? <span className={BK.muted}> *</span> : null}
      </label>
      {shape === 'textarea' ? (
        <textarea {...common} rows={4} className={cx(INPUT, BK.focus, 'h-auto py-2')} />
      ) : shape === 'select' ? (
        <select {...common} defaultValue="" className={cx(INPUT, BK.focus)}>
          <option value="" disabled>
            {placeholder || label}
          </option>
          {choices.map((c) => (
            <option key={c} value={c}>
              {c}
            </option>
          ))}
        </select>
      ) : (
        <input
          {...common}
          type={TYPES[kind]}
          autoComplete={AUTO[kind]}
          className={cx(INPUT, BK.focus)}
        />
      )}
    </div>
  )
}
