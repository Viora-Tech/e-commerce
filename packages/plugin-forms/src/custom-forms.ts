import { CommerceError, insertOutboxEvent } from '@commerce/core'
import type { StoreTx } from '@commerce/db'
import { and, count, desc, eq, inArray, ne } from 'drizzle-orm'
import {
  answerError,
  type CustomFormField,
  type CustomFormSettings,
  checkFormFile,
  cleanFields,
  cleanSettings,
  FORM_LIMITS,
  fileLimits,
  type FormStatus,
  formSlug,
  isEmail,
  type SubmissionFile,
  submitterOf,
} from './custom-form-types'
import { customForm, customFormSubmission } from './schema'

export type CustomFormRow = typeof customForm.$inferSelect
export type SubmissionRow = typeof customFormSubmission.$inferSelect

/** The slice of a storage provider the files need; the caller hands in the store's own. */
export type FormFileStorage = {
  put(input: { key: string; body: Uint8Array; contentType: string }): Promise<void>
  get(key: string): Promise<Uint8Array | null>
  delete(key: string): Promise<void>
}

export type FormInput = {
  title: string
  slug: string
  description: string
  fields: unknown
  settings: unknown
  status: FormStatus
}

/** A refusal the admin shows as it is (`code` picks the words). */
type FormErrorCode = 'NOT_FOUND' | 'SLUG_TAKEN' | 'TITLE' | 'NOTIFY_EMAIL' | 'NO_FIELDS'

export class FormError extends CommerceError {
  declare readonly code: FormErrorCode

  constructor(code: FormErrorCode, message: string) {
    super(code, message)
  }
}

/** Private folder of one form's uploads; never served by the public CDN path. */
const formFilesFolder = (storeId: string, formId: string) =>
  `stores/${storeId}/private/forms/${formId}/`

/** Every form, newest first, with how many submissions each has. */
export async function listCustomForms(tx: StoreTx) {
  const forms = await tx.select().from(customForm).orderBy(desc(customForm.createdAt))
  if (forms.length === 0) return []
  const counts = await tx
    .select({ formId: customFormSubmission.formId, n: count() })
    .from(customFormSubmission)
    .where(
      inArray(
        customFormSubmission.formId,
        forms.map((f) => f.id),
      ),
    )
    .groupBy(customFormSubmission.formId)
  const byForm = new Map(counts.map((c) => [c.formId, c.n]))
  return forms.map((f) => ({ ...f, submissions: byForm.get(f.id) ?? 0 }))
}

export async function getCustomForm(tx: StoreTx, id: string): Promise<CustomFormRow | null> {
  const [row] = await tx.select().from(customForm).where(eq(customForm.id, id))
  return row ?? null
}

/** The form behind `/forms/<slug>` unless it is still a draft (a closed one says so). */
export async function publicFormBySlug(tx: StoreTx, slug: string): Promise<CustomFormRow | null> {
  const [row] = await tx
    .select()
    .from(customForm)
    .where(and(eq(customForm.slug, slug), ne(customForm.status, 'draft')))
  return row ?? null
}

/** Checks a save and returns the values to write. */
async function checked(tx: StoreTx, input: FormInput, id: string | null) {
  const title = input.title.trim().slice(0, FORM_LIMITS.title)
  if (!title) throw new FormError('TITLE', 'Give the form a title')
  const slug = formSlug(input.slug || title) || 'form'
  const settings: CustomFormSettings = cleanSettings(input.settings)
  if (settings.notifyEmail && !isEmail(settings.notifyEmail)) {
    throw new FormError('NOTIFY_EMAIL', 'Enter a valid notification email')
  }
  const fields = cleanFields(input.fields)
  if (input.status === 'active' && fields.length === 0) {
    throw new FormError('NO_FIELDS', 'Add at least one field before making the form live')
  }
  const [taken] = await tx
    .select({ id: customForm.id })
    .from(customForm)
    .where(id ? and(eq(customForm.slug, slug), ne(customForm.id, id)) : eq(customForm.slug, slug))
  if (taken) throw new FormError('SLUG_TAKEN', 'Another form already uses this link')
  return {
    title,
    slug,
    description: input.description.trim().slice(0, FORM_LIMITS.description),
    fields,
    settings,
    status: input.status,
  }
}

export async function createCustomForm(
  tx: StoreTx,
  storeId: string,
  input: FormInput,
): Promise<CustomFormRow> {
  const values = await checked(tx, input, null)
  const [row] = await tx
    .insert(customForm)
    .values({ storeId, ...values })
    .returning()
  if (!row) throw new Error('form not saved')
  return row
}

export async function updateCustomForm(
  tx: StoreTx,
  id: string,
  input: FormInput,
): Promise<CustomFormRow> {
  const values = await checked(tx, input, id)
  const [row] = await tx
    .update(customForm)
    .set({ ...values, updatedAt: new Date() })
    .where(eq(customForm.id, id))
    .returning()
  if (!row) throw new FormError('NOT_FOUND', 'Form not found')
  return row
}

/** Deletes the form, its submissions (cascade) and their uploaded files. */
export async function deleteCustomForm(
  tx: StoreTx,
  id: string,
  storage: FormFileStorage | null,
): Promise<void> {
  const files = await tx
    .select({ files: customFormSubmission.files })
    .from(customFormSubmission)
    .where(eq(customFormSubmission.formId, id))
  const [gone] = await tx
    .delete(customForm)
    .where(eq(customForm.id, id))
    .returning({ id: customForm.id })
  if (!gone) throw new FormError('NOT_FOUND', 'Form not found')
  if (!storage) return
  // After the delete: a file left behind is harmless, a row pointing at no file is not.
  for (const f of files.flatMap((r) => r.files)) await storage.delete(f.path).catch(() => {})
}

/** One file as the shop's form page sent it. */
export type IncomingFile = { key: string; name: string; type: string; bytes: Uint8Array }

export type SubmissionCheck =
  | { ok: true; data: Record<string, string>; files: IncomingFile[] }
  | { ok: false; errors: Record<string, string> }

/**
 * Checks a post against the form: every typed answer by its field's rules, files by type, size
 * and count, and answers to fields the form does not have are dropped.
 */
export function checkSubmission(
  fields: CustomFormField[],
  values: Record<string, string>,
  files: IncomingFile[],
): SubmissionCheck {
  const errors: Record<string, string> = {}
  const data: Record<string, string> = {}
  const kept: IncomingFile[] = []
  let total = 0
  for (const field of fields) {
    if (field.type === 'file') {
      const mine = files.filter((f) => f.key === field.key && f.bytes.byteLength > 0)
      if (mine.length === 0 && field.required) errors[field.key] = 'required'
      const limit = fileLimits(field)
      if (mine.length > limit.files) errors[field.key] = 'fileCount'
      for (const f of mine.slice(0, limit.files)) {
        const check = checkFormFile({ type: f.type, size: f.bytes.byteLength }, limit.bytes)
        if (!check.ok) errors[field.key] = check.error
        total += f.bytes.byteLength
        kept.push(f)
      }
      continue
    }
    const max = field.type === 'textarea' ? FORM_LIMITS.textarea : FORM_LIMITS.text
    const value = (values[field.key] ?? '').trim().slice(0, max)
    const err = answerError(field, value)
    if (err) errors[field.key] = err
    if (value) data[field.key] = value
  }
  if (total > FORM_LIMITS.postBytes) errors._files = 'filesTotal'
  return Object.keys(errors).length > 0 ? { ok: false, errors } : { ok: true, data, files: kept }
}

const fileName = (name: string, ext: string) => {
  const base = name
    .replace(/[\\/:*?"<>|\p{Cc}]+/gu, ' ')
    .trim()
    .slice(0, 120)
  return base || `file.${ext}`
}

/**
 * Saves a checked post and queues the notification email (outbox, same transaction). Files go
 * to the store's private folder after the insert: a storage failure throws and rolls it back.
 */
export async function saveSubmission(
  tx: StoreTx,
  storeId: string,
  form: Pick<CustomFormRow, 'id' | 'fields'>,
  input: { data: Record<string, string>; files: IncomingFile[]; ip: string },
  storage: FormFileStorage | null,
): Promise<string> {
  if (input.files.length > 0 && !storage) throw new Error('no file storage for this store')
  const who = submitterOf(form.fields, input.data)
  const files: SubmissionFile[] = []
  const uploads: { path: string; file: IncomingFile }[] = []
  for (const f of input.files) {
    const field = form.fields.find((x) => x.key === f.key && x.type === 'file')
    if (!field) continue
    const check = checkFormFile({ type: f.type, size: f.bytes.byteLength }, fileLimits(field).bytes)
    if (!check.ok) continue
    const path = `${formFilesFolder(storeId, form.id)}${crypto.randomUUID()}.${check.ext}`
    files.push({
      key: f.key,
      filename: fileName(f.name, check.ext),
      path,
      size: f.bytes.byteLength,
      contentType: f.type.toLowerCase(),
    })
    uploads.push({ path, file: f })
  }
  const [row] = await tx
    .insert(customFormSubmission)
    .values({
      storeId,
      formId: form.id,
      data: input.data,
      files,
      submitterName: who.name,
      submitterEmail: who.email,
      ip: input.ip.slice(0, 64),
    })
    .returning({ id: customFormSubmission.id })
  if (!row) throw new Error('submission not saved')
  for (const u of uploads) {
    await storage?.put({ key: u.path, body: u.file.bytes, contentType: u.file.type.toLowerCase() })
  }
  await insertOutboxEvent(tx, storeId, 'forms.submission_received', { formSubmissionId: row.id })
  return row.id
}

/** A form's submissions, newest first (the latest 500). */
export function listSubmissions(tx: StoreTx, formId: string, limit = 500) {
  return tx
    .select()
    .from(customFormSubmission)
    .where(eq(customFormSubmission.formId, formId))
    .orderBy(desc(customFormSubmission.createdAt))
    .limit(limit)
}

export async function getSubmission(tx: StoreTx, id: string): Promise<SubmissionRow | null> {
  const [row] = await tx.select().from(customFormSubmission).where(eq(customFormSubmission.id, id))
  return row ?? null
}

/** One uploaded file of a submission, read from private storage for a staff download. */
export async function submissionFile(
  tx: StoreTx,
  submissionId: string,
  index: number,
  storage: FormFileStorage,
): Promise<{ name: string; type: string; bytes: Uint8Array } | null> {
  const row = await getSubmission(tx, submissionId)
  const file = row?.files[index]
  if (!file) return null
  const bytes = await storage.get(file.path)
  return bytes ? { name: file.filename, type: file.contentType, bytes } : null
}

const csvCell = (v: string) => {
  // A leading = + - @ would run as a formula in a spreadsheet; quote it as text.
  const safe = /^[=+\-@\t\r]/.test(v) ? `'${v}` : v
  return /[",\n\r]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe
}

/** All of a form's submissions as CSV: one column per field (files by name), then the date. */
export function submissionsCsv(fields: CustomFormField[], rows: SubmissionRow[]): string {
  const head = [...fields.map((f) => f.label), 'Submitted at']
  const lines = rows.map((r) => [
    ...fields.map((f) =>
      f.type === 'file'
        ? r.files
            .filter((x) => x.key === f.key)
            .map((x) => x.filename)
            .join('; ')
        : (r.data[f.key] ?? ''),
    ),
    r.createdAt.toISOString(),
  ])
  return [head, ...lines].map((cells) => cells.map(csvCell).join(',')).join('\r\n')
}

/** Uploaded file names for the email; the files themselves stay in the admin. */
const fileNames = (names: string[]) => (names.length ? `${names.join(', ')} (in the admin)` : '')

/** The text of a submission for the store's email: each answer under its label. */
export function submissionText(fields: CustomFormField[], row: SubmissionRow): string {
  return fields
    .map((f) => {
      const value =
        f.type === 'file'
          ? fileNames(row.files.filter((x) => x.key === f.key).map((x) => x.filename))
          : (row.data[f.key] ?? '')
      return value ? `${f.label}: ${value}` : ''
    })
    .filter(Boolean)
    .join('\n')
}
