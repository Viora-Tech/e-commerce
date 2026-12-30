/**
 * The shape of a form the merchant builds (Forms app) and the rules both sides check: the admin
 * builder, the shop's form page in the browser, and the server again on every write. Pure and
 * client-safe; no database or server import here.
 */

import { slugify } from '@commerce/core/catalog'
import { type Signature, SignatureSchema } from '@commerce/core/contracts'

export const FORM_FIELD_TYPES = [
  'text',
  'textarea',
  'email',
  'phone',
  'select',
  'url',
  'file',
  'agreement',
  'signature',
] as const
export type FieldType = (typeof FORM_FIELD_TYPES)[number]

export const FORM_STATUSES = ['draft', 'active', 'closed'] as const
export type FormStatus = (typeof FORM_STATUSES)[number]

export type CustomFormField = {
  /** Stable name of the answer in `data` (`company_name`); made from the label. */
  key: string
  label: string
  type: FieldType
  placeholder?: string | undefined
  /**
   * A line under the field ("List all models, one per line"). On an `agreement` field it is the
   * text beside the tick box; `{field_key}` in it is filled with that field's answer.
   */
  help?: string | undefined
  required?: boolean | undefined
  /** For `select`: the choices offered. */
  options?: string[] | undefined
  /** For `file`: how many files the field takes (1–10; unset = 3). */
  maxFiles?: number | undefined
  /** For `file`: largest size of one file, in MB (1–20; unset = 8). */
  maxFileMb?: number | undefined
}

export type CustomFormSettings = {
  submitLabel: string
  successMessage: string
  /** Where each submission is emailed; empty sends it to the store's contact address. */
  notifyEmail: string
}

/** A ticked `agreement` field: the words as the person saw them, filled in, and when. */
export type AgreementAnswer = { agreed: true; text: string; at: string }

/** A `signature` field: the drawn points (box and rules as contracts), the typed name, when. */
export type SignatureAnswer = { name: string; strokes: Signature; at: string }

/** One answer in a submission's `data`: text for typed fields, an object for the two above. */
export type FormAnswer = string | AgreementAnswer | SignatureAnswer

/** One uploaded file of a submission. `key` is the field; `path` the private storage key. */
export type SubmissionFile = {
  key: string
  filename: string
  path: string
  size: number
  contentType: string
}

export const FORM_LIMITS = {
  title: 120,
  slug: 60,
  description: 2000,
  fields: 40,
  label: 120,
  key: 50,
  placeholder: 200,
  help: 300,
  options: 30,
  option: 100,
  submitLabel: 40,
  successMessage: 500,
  /** Longest answer to a one-line field, and to a paragraph. */
  text: 500,
  textarea: 5000,
  /** A signer's typed name (as contracts), and the longest drawing a post may carry. */
  signerName: 120,
  signatureChars: 64_000,
  /** A file field's defaults and the most the merchant may set (Max files, Max size per file). */
  filesPerField: 3,
  maxFilesPerField: 10,
  fileMb: 8,
  maxFileMb: 20,
  /** All files of one post together; the shop's proxy buffers up to 55 MB (next.config.ts). */
  postBytes: 50 * 1024 * 1024,
} as const

const MB = 1024 * 1024

const whole = (v: unknown, min: number, max: number): number | null => {
  const n = typeof v === 'string' && v.trim() !== '' ? Number(v) : v
  return typeof n === 'number' && Number.isFinite(n)
    ? Math.min(max, Math.max(min, Math.round(n)))
    : null
}

/** How many files a file field takes and how big one may be, with the defaults filled in. */
export function fileLimits(field: Pick<CustomFormField, 'maxFiles' | 'maxFileMb'>): {
  files: number
  mb: number
  bytes: number
} {
  const files = whole(field.maxFiles, 1, FORM_LIMITS.maxFilesPerField) ?? FORM_LIMITS.filesPerField
  const mb = whole(field.maxFileMb, 1, FORM_LIMITS.maxFileMb) ?? FORM_LIMITS.fileMb
  return { files, mb, bytes: mb * MB }
}

export const FILE_TYPES: Record<string, string> = {
  'application/pdf': 'pdf',
  'image/jpeg': 'jpg',
  'image/png': 'png',
}

export const DEFAULT_SETTINGS: CustomFormSettings = {
  submitLabel: 'Submit',
  successMessage: 'Thank you! We have received your details.',
  notifyEmail: '',
}

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/
const PHONE = /^[+()\d\s-]{6,20}$/

/** "WPC Authorization" → "wpc-authorization": lowercase letters, digits and single dashes. */
export function formSlug(text: string): string {
  return slugify(text).slice(0, FORM_LIMITS.slug).replace(/-+$/, '')
}

/** "Company Name" → "company_name"; never empty. */
export function keyFromLabel(label: string): string {
  const key = slugify(label).replace(/-/g, '_').slice(0, FORM_LIMITS.key)
  return key || 'field'
}

export const isEmail = (v: string) => EMAIL.test(v)

const clip = (v: unknown, max: number): string =>
  typeof v === 'string' ? v.trim().slice(0, max) : ''

/**
 * The fields as they may be saved: known types only, a label on each, unique keys (a repeat gets
 * `_2`), options only on a select and at least one there. Bad rows are dropped, never guessed.
 */
export function cleanFields(input: unknown): CustomFormField[] {
  if (!Array.isArray(input)) return []
  const out: CustomFormField[] = []
  const used = new Set<string>()
  for (const raw of input.slice(0, FORM_LIMITS.fields)) {
    if (!raw || typeof raw !== 'object') continue
    const r = raw as Record<string, unknown>
    const label = clip(r.label, FORM_LIMITS.label)
    const type = FORM_FIELD_TYPES.find((t) => t === r.type)
    if (!label || !type) continue
    let key = keyFromLabel(clip(r.key, FORM_LIMITS.key) || label)
    for (let n = 2; used.has(key); n++) key = `${keyFromLabel(label).slice(0, 45)}_${n}`
    used.add(key)
    const options =
      type === 'select' && Array.isArray(r.options)
        ? [...new Set(r.options.map((o) => clip(o, FORM_LIMITS.option)).filter(Boolean))].slice(
            0,
            FORM_LIMITS.options,
          )
        : []
    if (type === 'select' && options.length === 0) continue
    const field: CustomFormField = { key, label, type, required: r.required === true }
    const placeholder = clip(r.placeholder, FORM_LIMITS.placeholder)
    const help = clip(r.help, FORM_LIMITS.help)
    if (placeholder && type !== 'file' && type !== 'select' && type !== 'agreement') {
      field.placeholder = placeholder
    }
    if (help) field.help = help
    if (type === 'select') field.options = options
    if (type === 'file') {
      const maxFiles = whole(r.maxFiles, 1, FORM_LIMITS.maxFilesPerField)
      const maxFileMb = whole(r.maxFileMb, 1, FORM_LIMITS.maxFileMb)
      if (maxFiles !== null) field.maxFiles = maxFiles
      if (maxFileMb !== null) field.maxFileMb = maxFileMb
    }
    out.push(field)
  }
  return out
}

/** The settings as they may be saved; a bad notify address is refused by the caller first. */
export function cleanSettings(input: unknown): CustomFormSettings {
  const r = (input && typeof input === 'object' ? input : {}) as Record<string, unknown>
  return {
    submitLabel: clip(r.submitLabel, FORM_LIMITS.submitLabel) || DEFAULT_SETTINGS.submitLabel,
    successMessage:
      clip(r.successMessage, FORM_LIMITS.successMessage) || DEFAULT_SETTINGS.successMessage,
    notifyEmail: clip(r.notifyEmail, 254).toLowerCase(),
  }
}

export type AnswerError =
  | 'required'
  | 'email'
  | 'phone'
  | 'url'
  | 'choice'
  | 'agree'
  | 'signature'
  | 'signatureName'

/** The value an `agreement` tick box posts when ticked. */
export const AGREED = 'yes'

/** The post's name of a signature field's typed name; a dot never appears in a key. */
export const signerNameKey = (key: string) => `${key}.name`

/** The fields whose typed answer can fill an agreement's `{field_key}`. */
const isTyped = (f: CustomFormField) =>
  f.type !== 'file' && f.type !== 'agreement' && f.type !== 'signature'

/**
 * An agreement's words with each `{field_key}` replaced by that field's answer (`____` while it
 * is blank). An unknown key stays as typed, so the merchant notices it. Plain text only.
 */
export function agreementText(
  field: CustomFormField,
  fields: CustomFormField[],
  values: Record<string, string>,
): string {
  const words = field.help || field.label
  const typed = new Set(fields.filter(isTyped).map((f) => f.key))
  return words.replace(/\{(\w{1,50})\}/g, (blank, key: string) =>
    typed.has(key) ? (values[key] ?? '').trim().slice(0, FORM_LIMITS.text) || '____' : blank,
  )
}

/** The drawn points a signature field posted (JSON), checked like a contract's; null if none. */
export function readSignature(raw: string | undefined): Signature | null | 'bad' {
  const v = (raw ?? '').trim()
  if (!v || v === '[]') return null
  if (v.length > FORM_LIMITS.signatureChars) return 'bad'
  try {
    const parsed = SignatureSchema.safeParse(JSON.parse(v))
    return parsed.success ? parsed.data : 'bad'
  } catch {
    return 'bad'
  }
}

/**
 * Why a signature field's post is refused, or null: nothing at all is fine unless required; a
 * drawing needs a name and a name a drawing; a tap or too many points is not a signature.
 */
export function signatureError(
  field: CustomFormField,
  raw: string | undefined,
  name: string | undefined,
): AnswerError | null {
  const strokes = readSignature(raw)
  const who = (name ?? '').trim()
  if (strokes === null && !who) return field.required ? 'signature' : null
  if (strokes === null || strokes === 'bad') return 'signature'
  if (who.length < 2) return 'signatureName'
  return null
}

/**
 * Why one typed answer is refused, or null. Files are checked by `checkFormFile`, signatures by
 * `signatureError`; an agreement's value is `AGREED` when ticked.
 */
export function answerError(field: CustomFormField, value: string): AnswerError | null {
  if (field.type === 'file' || field.type === 'signature') return null
  if (field.type === 'agreement') {
    return field.required && value.trim() !== AGREED ? 'agree' : null
  }
  const v = value.trim()
  if (!v) return field.required ? 'required' : null
  if (field.type === 'email' && !isEmail(v)) return 'email'
  if (field.type === 'phone' && !PHONE.test(v)) return 'phone'
  if (field.type === 'url') {
    try {
      const u = new URL(v)
      if (u.protocol !== 'https:' && u.protocol !== 'http:') return 'url'
    } catch {
      return 'url'
    }
  }
  if (field.type === 'select' && !(field.options ?? []).includes(v)) return 'choice'
  return null
}

export type FileError = 'fileType' | 'fileSize'

/** The file's saved ending, or why it is refused (PDF, JPG or PNG, up to `maxBytes`). */
export function checkFormFile(
  file: { type: string; size: number },
  maxBytes: number,
): { ok: true; ext: string } | { ok: false; error: FileError } {
  const ext = FILE_TYPES[file.type.toLowerCase()]
  if (!ext) return { ok: false, error: 'fileType' }
  if (file.size <= 0 || file.size > maxBytes) return { ok: false, error: 'fileSize' }
  return { ok: true, ext }
}

const textOf = (v: FormAnswer | undefined): string => (typeof v === 'string' ? v : '')

/** Who sent it, for the list: the first name-like and the first email answer. */
export function submitterOf(
  fields: CustomFormField[],
  data: Record<string, FormAnswer>,
): { name: string; email: string } {
  const email = fields.find((f) => f.type === 'email' && textOf(data[f.key]))
  const text = fields.filter((f) => f.type === 'text' && textOf(data[f.key]))
  // "Contact Person Name" before "Company Name": the person is who to answer.
  const named =
    text.find((f) => /person|contact/i.test(f.label)) ??
    text.find((f) => /name/i.test(f.label)) ??
    text[0]
  return {
    name: textOf(named ? data[named.key] : '').slice(0, 200),
    email: textOf(email ? data[email.key] : '').slice(0, 254),
  }
}

export const isAgreement = (v: FormAnswer | undefined): v is AgreementAnswer =>
  typeof v === 'object' && v !== null && 'agreed' in v && v.agreed === true

export const isSignature = (v: FormAnswer | undefined): v is SignatureAnswer =>
  typeof v === 'object' && v !== null && 'strokes' in v && Array.isArray(v.strokes)

/**
 * One answer as a line of text (CSV, email, search): "Agreed at <time>", "Signed by <name> at
 * <time>", or the text itself. `at` is the ISO time, as the CSV's "Submitted at" column.
 */
export function answerLine(v: FormAnswer | undefined): string {
  if (isAgreement(v)) return `Agreed at ${v.at}`
  if (isSignature(v)) return `Signed by ${v.name} at ${v.at}`
  return textOf(v)
}
