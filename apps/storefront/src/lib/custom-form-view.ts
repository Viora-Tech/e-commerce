import 'server-only'

import { documentStorage } from '@commerce/core'
import {
  type CustomFormField,
  type CustomFormSettings,
  checkSubmission,
  FORM_LIMITS,
  type IncomingFile,
  publicFormBySlug,
  saveSubmission,
} from '@commerce/plugin-forms/server'
import { headers } from 'next/headers'
import { cache } from 'react'
import { formsInstalled } from './forms-context'
import { nudgeOutbox } from './outbox'
import { clientIp, rateLimited } from './rate-limit'
import { inStore } from './store-context'

/** What the shop's form page draws: the merchant's form, without anything internal. */
export type CustomFormView = {
  title: string
  description: string
  fields: CustomFormField[]
  settings: Pick<CustomFormSettings, 'submitLabel' | 'successMessage'>
  closed: boolean
}

/** The form behind `/forms/<slug>`, or null (no app, no such form, or a draft). One read per request. */
export const loadCustomForm = cache(
  async (storeId: string, slug: string): Promise<CustomFormView | null> =>
    inStore(storeId, async (tx) => {
      if (!(await formsInstalled(tx, storeId))) return null
      const form = await publicFormBySlug(tx, slug)
      if (!form) return null
      return {
        title: form.title,
        description: form.description,
        fields: form.fields,
        settings: {
          submitLabel: form.settings.submitLabel,
          successMessage: form.settings.successMessage,
        },
        closed: form.status !== 'active',
      }
    }),
)

/** Per IP and store: a person sends a form a few times, a script hundreds. */
const SUBMIT_RULE = { limit: 5, windowMs: 10 * 60_000 }

/** The hidden field a person never fills; a bot that does is answered "sent" and nothing is kept. */
export const FORM_HONEYPOT = 'company_website_url'

export type SubmitResult =
  | { ok: true }
  | {
      ok: false
      error: 'limited' | 'closed' | 'failed' | 'invalid'
      fields?: Record<string, string>
    }

/**
 * A post from `/forms/<slug>`: the store is the one the hostname resolved to, never the body.
 * Checked against the form's fields again here, whatever the browser checked.
 */
export async function submitCustomForm(
  storeId: string,
  slug: string,
  request: Request,
): Promise<SubmitResult> {
  const ip = clientIp(await headers())
  const length = Number(request.headers.get('content-length') ?? 0)
  if (length > FORM_LIMITS.postBytes + 512 * 1024) {
    return { ok: false, error: 'invalid', fields: { _files: 'filesTotal' } }
  }
  if (!(await rateLimited('custom-form:ip', `${storeId}:${ip}`, SUBMIT_RULE)).ok) {
    return { ok: false, error: 'limited' }
  }
  const body = await request.formData().catch(() => null)
  if (!body) return { ok: false, error: 'failed' }
  const trap = body.get(FORM_HONEYPOT)
  if (typeof trap === 'string' && trap.trim() !== '') return { ok: true }

  const values: Record<string, string> = {}
  const files: IncomingFile[] = []
  for (const [key, value] of body.entries()) {
    if (typeof value === 'string') values[key] = value
    else if (value.size > 0 && files.length < 40) {
      files.push({
        key,
        name: value.name,
        type: value.type,
        bytes: new Uint8Array(await value.arrayBuffer()),
      })
    }
  }

  return inStore(storeId, async (tx) => {
    if (!(await formsInstalled(tx, storeId))) return { ok: false, error: 'closed' } as const
    const form = await publicFormBySlug(tx, slug)
    if (form?.status !== 'active') return { ok: false, error: 'closed' } as const
    const checked = checkSubmission(form.fields, values, files)
    if (!checked.ok) return { ok: false, error: 'invalid', fields: checked.errors } as const
    const storage = checked.files.length > 0 ? await documentStorage(tx, storeId) : null
    await saveSubmission(
      tx,
      storeId,
      form,
      { data: checked.data, files: checked.files, ip },
      storage,
    )
    return { ok: true } as const
  }).then(async (result) => {
    if (result.ok) await nudgeOutbox(storeId)
    return result
  })
}
