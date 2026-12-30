'use client'

import type { Signature } from '@commerce/core/contracts'
import {
  AGREED,
  agreementText,
  answerError,
  checkFormFile,
  type CustomFormField as Field,
  FORM_LIMITS,
  fileLimits,
  signatureError,
  signerNameKey,
} from '@commerce/plugin-forms/types'
import { type FormEvent, useState } from 'react'
import { customFormContent } from '@/data/custom-form'
import { CK_BUTTON_PRIMARY, CK_CARD, CK_HEADING, CK_LINK } from '@/lib/checkout-classes'
import type { CustomFormView } from '@/lib/custom-form-view'
import CustomFormAgreement from './custom-form-agreement'
import CustomFormField from './custom-form-field'
import CustomFormSignature from './custom-form-signature'

type CustomFormPageProps = { form: CustomFormView }

type Errors = Record<string, string>

const errorWords = (code: string, field?: Field): string => {
  const words = customFormContent.errors
  if (field?.type === 'file' && code === 'fileSize') return words.fileSizeOf(fileLimits(field).mb)
  if (field?.type === 'file' && code === 'fileCount') {
    return words.fileCountOf(fileLimits(field).files)
  }
  const plain = (words as Record<string, unknown>)[code]
  return typeof plain === 'string' ? plain : words.failed
}

/** The browser's check before sending; the server checks everything again. */
function localErrors(
  fields: Field[],
  values: Record<string, string>,
  files: Record<string, File[]>,
  signatures: Record<string, Signature>,
) {
  const errors: Errors = {}
  let total = 0
  for (const f of fields) {
    if (f.type === 'signature') {
      const strokes = signatures[f.key] ?? []
      const raw = strokes.length ? JSON.stringify(strokes) : ''
      const err = signatureError(f, raw, values[signerNameKey(f.key)])
      if (err) errors[f.key] = err
      continue
    }
    if (f.type === 'file') {
      const mine = files[f.key] ?? []
      if (f.required && mine.length === 0) errors[f.key] = 'required'
      const limit = fileLimits(f)
      if (mine.length > limit.files) errors[f.key] = 'fileCount'
      for (const file of mine) {
        const check = checkFormFile(file, limit.bytes)
        if (!check.ok) errors[f.key] = check.error
        total += file.size
      }
      continue
    }
    const err = answerError(f, values[f.key] ?? '')
    if (err) errors[f.key] = err
  }
  if (total > FORM_LIMITS.postBytes) errors._files = 'filesTotal'
  return errors
}

/** A form the merchant built: title, description, the fields, then a thank-you once sent. */
export default function CustomFormPage({ form }: CustomFormPageProps) {
  // Hooks
  const [values, setValues] = useState<Record<string, string>>({})
  const [files, setFiles] = useState<Record<string, File[]>>({})
  const [signatures, setSignatures] = useState<Record<string, Signature>>({})
  const [errors, setErrors] = useState<Errors>({})
  const [banner, setBanner] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [sent, setSent] = useState(false)

  // Event handlers
  const handleSubmit = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault()
    const found = localErrors(form.fields, values, files, signatures)
    setErrors(found)
    if (Object.keys(found).length > 0) {
      setBanner(errorWords(found._files ? 'filesTotal' : 'summary'))
      document.getElementById(`cf-${Object.keys(found).find((k) => k !== '_files')}`)?.focus()
      return
    }
    setBusy(true)
    setBanner(null)
    try {
      const body = new FormData(e.currentTarget)
      for (const f of form.fields) {
        if (f.type !== 'file') continue
        body.delete(f.key)
        for (const file of files[f.key] ?? []) body.append(f.key, file, file.name)
      }
      const res = await fetch(`${window.location.pathname.replace(/\/$/, '')}/submit`, {
        method: 'POST',
        body,
      })
      const result = (await res.json().catch(() => null)) as {
        ok: boolean
        error?: string
        fields?: Errors
      } | null
      if (result?.ok) {
        setSent(true)
        window.scrollTo({ top: 0 })
        return
      }
      if (result?.fields) setErrors(result.fields)
      setBanner(errorWords(result?.error === 'invalid' ? 'summary' : (result?.error ?? 'failed')))
    } catch {
      setBanner(errorWords('failed'))
    } finally {
      setBusy(false)
    }
  }
  const handleAgain = () => {
    setValues({})
    setFiles({})
    setSignatures({})
    setErrors({})
    setSent(false)
  }

  // Render logic
  const copy = customFormContent

  if (sent) {
    return (
      <main className="py-6">
        <div className={`${CK_CARD} flex flex-col items-center gap-3 px-6 py-10 text-center`}>
          <h1 className={`${CK_HEADING} text-[1.5rem]!`}>{copy.done.title}</h1>
          <p className="max-w-[28rem] whitespace-pre-line text-ck-muted">
            {form.settings.successMessage}
          </p>
          <button type="button" className={CK_LINK} onClick={handleAgain}>
            {copy.done.again}
          </button>
        </div>
      </main>
    )
  }

  return (
    <main className="flex flex-col gap-5 pt-2 pb-16">
      <header className="flex flex-col gap-2">
        <h1 className={`${CK_HEADING} text-[1.625rem]!`}>{form.title}</h1>
        {form.description ? (
          <p className="whitespace-pre-line text-ck-muted">{form.description}</p>
        ) : null}
      </header>
      {form.closed ? (
        <p className={`${CK_CARD} px-5 py-6 text-ck-muted`}>{copy.errors.closed}</p>
      ) : (
        <form
          noValidate
          onSubmit={handleSubmit}
          className={`${CK_CARD} flex flex-col gap-5 px-5 py-6 sm:px-6`}
        >
          {/* A trap for bots: hidden from people and from screen readers. */}
          <input
            type="text"
            name="company_website_url"
            tabIndex={-1}
            autoComplete="off"
            aria-hidden="true"
            className="absolute -left-[625rem] size-px opacity-0"
          />
          {form.fields.map((f) => {
            const code = errors[f.key]
            const error = code ? errorWords(code, f) : null
            const setValue = (key: string, v: string) => setValues((s) => ({ ...s, [key]: v }))
            if (f.type === 'agreement') {
              return (
                <CustomFormAgreement
                  key={f.key}
                  field={f}
                  text={agreementText(f, form.fields, values)}
                  agreed={values[f.key] === AGREED}
                  error={error}
                  onAgreed={(on) => setValue(f.key, on ? AGREED : '')}
                />
              )
            }
            if (f.type === 'signature') {
              return (
                <CustomFormSignature
                  key={f.key}
                  field={f}
                  strokes={signatures[f.key] ?? []}
                  name={values[signerNameKey(f.key)] ?? ''}
                  drawError={code === 'signatureName' ? null : error}
                  nameError={code === 'signatureName' ? error : null}
                  onStrokes={(update) =>
                    setSignatures((s) => ({ ...s, [f.key]: update(s[f.key] ?? []) }))
                  }
                  onName={(v) => setValue(signerNameKey(f.key), v)}
                />
              )
            }
            return (
              <CustomFormField
                key={f.key}
                field={f}
                value={values[f.key] ?? ''}
                files={files[f.key] ?? []}
                error={error}
                onValue={(v) => setValue(f.key, v)}
                onFiles={(list) => setFiles((s) => ({ ...s, [f.key]: list }))}
              />
            )
          })}
          {banner ? (
            <p role="alert" className="text-[0.875rem] text-ck-danger">
              {banner}
            </p>
          ) : null}
          <button type="submit" disabled={busy} className={CK_BUTTON_PRIMARY}>
            {busy ? copy.sending : form.settings.submitLabel}
          </button>
        </form>
      )}
    </main>
  )
}
