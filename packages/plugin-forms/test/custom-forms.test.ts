import { createDb, outboxEvent, store, withStore } from '@commerce/db'
import { resetDb } from '@commerce/db/test'
import { eq } from 'drizzle-orm'
import { afterAll, beforeEach, describe, expect, it } from 'vitest'
import {
  answerError,
  checkFormFile,
  cleanFields,
  fileLimits,
  formSlug,
  keyFromLabel,
  submitterOf,
} from '../src/custom-form-types'
import {
  checkSubmission,
  createCustomForm,
  type FormFileStorage,
  listCustomForms,
  listSubmissions,
  publicFormBySlug,
  saveSubmission,
  submissionFile,
  submissionsCsv,
  updateCustomForm,
} from '../src/custom-forms'

const owner = createDb(process.env.DATABASE_URL_OWNER as string)
const app = createDb(process.env.DATABASE_URL as string)

beforeEach(async () => {
  await resetDb(owner)
})
afterAll(async () => {
  await owner.$client.end()
  await app.$client.end()
})

const FIELDS = [
  { key: '', label: 'Company Name', type: 'text', required: true },
  { key: '', label: 'Contact Person Name', type: 'text', required: true },
  { key: '', label: 'Contact Email', type: 'email', required: true },
  { key: '', label: 'Country', type: 'select', options: ['India', 'China'] },
  { key: '', label: 'RF Test Report PDF', type: 'file' },
]

const pdf = (key: string, size = 10) => ({
  key,
  name: 'report.pdf',
  type: 'application/pdf',
  bytes: new Uint8Array(size),
})

function memoryStorage(): FormFileStorage & { files: Map<string, Uint8Array> } {
  const files = new Map<string, Uint8Array>()
  return {
    files,
    put: async ({ key, body }) => {
      files.set(key, body)
    },
    get: async (key) => files.get(key) ?? null,
    delete: async (key) => {
      files.delete(key)
    },
  }
}

describe('form rules', () => {
  it('makes slugs and keys from titles and labels', () => {
    expect(formSlug('WPC ETA Authorization — Manufacturer Details')).toBe(
      'wpc-eta-authorization-manufacturer-details',
    )
    expect(keyFromLabel('Brand / Trademark')).toBe('brand_trademark')
    expect(keyFromLabel('!!!')).toBe('field')
  })

  it('cleans fields: unique keys, choices only on a select, bad rows dropped', () => {
    const out = cleanFields([
      { label: 'Name', type: 'text', options: ['x'] },
      { label: 'Name', type: 'text' },
      { label: 'Pick', type: 'select', options: [] },
      { label: '', type: 'text' },
      { label: 'Odd', type: 'nope' },
    ])
    expect(out.map((f) => f.key)).toEqual(['name', 'name_2'])
    expect(out[0]?.options).toBeUndefined()
  })

  it('checks answers by type', () => {
    const f = { key: 'e', label: 'E', type: 'email' as const, required: true }
    expect(answerError(f, '')).toBe('required')
    expect(answerError(f, 'nope')).toBe('email')
    expect(answerError(f, 'a@b.co')).toBeNull()
    expect(answerError({ key: 'u', label: 'U', type: 'url' }, 'javascript:alert(1)')).toBe('url')
    const eight = 8 * 1024 * 1024
    expect(checkFormFile({ type: 'application/x-msdownload', size: 10 }, eight)).toEqual({
      ok: false,
      error: 'fileType',
    })
    expect(checkFormFile({ type: 'application/pdf', size: 9 * 1024 * 1024 }, eight)).toEqual({
      ok: false,
      error: 'fileSize',
    })
  })

  it('keeps a file field\'s own limits, within the caps', () => {
    const [own, capped, plain] = cleanFields([
      { label: 'Report', type: 'file', maxFiles: 5, maxFileMb: 15 },
      { label: 'Big', type: 'file', maxFiles: 99, maxFileMb: '200' },
      { label: 'Name', type: 'text', maxFiles: 5 },
    ])
    expect(own).toMatchObject({ maxFiles: 5, maxFileMb: 15 })
    expect(fileLimits(own!)).toEqual({ files: 5, mb: 15, bytes: 15 * 1024 * 1024 })
    expect(capped).toMatchObject({ maxFiles: 10, maxFileMb: 20 })
    expect(plain).not.toHaveProperty('maxFiles')
    expect(fileLimits({})).toEqual({ files: 3, mb: 8, bytes: 8 * 1024 * 1024 })
  })

  it('checks each file field against its own limits', () => {
    const fields = cleanFields([{ label: 'Report', type: 'file', maxFiles: 1, maxFileMb: 2 }])
    const pdf = (mb: number) => ({
      key: 'report',
      name: 'r.pdf',
      type: 'application/pdf',
      bytes: new Uint8Array(mb * 1024 * 1024),
    })
    expect(checkSubmission(fields, {}, [pdf(1)]).ok).toBe(true)
    expect(checkSubmission(fields, {}, [pdf(3)])).toMatchObject({ errors: { report: 'fileSize' } })
    expect(checkSubmission(fields, {}, [pdf(1), pdf(1)])).toMatchObject({
      errors: { report: 'fileCount' },
    })
  })

  it('takes the contact person, not the company, as the sender', () => {
    const fields = cleanFields(FIELDS)
    expect(
      submitterOf(fields, {
        company_name: 'Acme',
        contact_person_name: 'Li Wei',
        contact_email: 'li@acme.cn',
      }),
    ).toEqual({ name: 'Li Wei', email: 'li@acme.cn' })
  })

  it('refuses missing answers and drops fields the form does not have', () => {
    const fields = cleanFields(FIELDS)
    const bad = checkSubmission(fields, { company_name: 'Acme', country: 'Mars' }, [])
    expect(bad.ok).toBe(false)
    if (!bad.ok) {
      expect(bad.errors).toMatchObject({
        contact_person_name: 'required',
        contact_email: 'required',
        country: 'choice',
      })
    }
    const good = checkSubmission(
      fields,
      {
        company_name: 'Acme',
        contact_person_name: 'Li',
        contact_email: 'li@acme.cn',
        extra: 'x',
      },
      [pdf('rf_test_report_pdf'), pdf('elsewhere')],
    )
    expect(good.ok).toBe(true)
    if (good.ok) {
      expect(good.data.extra).toBeUndefined()
      expect(good.files).toHaveLength(1)
    }
  })

  it('writes CSV with formulas made harmless', () => {
    const fields = cleanFields([{ label: 'Name', type: 'text' }])
    const csv = submissionsCsv(fields, [
      {
        data: { name: '=HYPERLINK("x")' },
        files: [],
        createdAt: new Date('2026-12-29T10:00:00Z'),
      } as never,
    ])
    expect(csv).toBe('Name,Submitted at\r\n"\'=HYPERLINK(""x"")",2026-12-29T10:00:00.000Z')
  })
})

describe('forms in the database', () => {
  it('creates, refuses a taken link, saves a post with its file privately and queues the email', async () => {
    const [s] = await owner.insert(store).values({ name: 'Shop', slug: 'shop' }).returning()
    const storeId = s?.id as string
    const storage = memoryStorage()

    const form = await withStore(app, storeId, (tx) =>
      createCustomForm(tx, storeId, {
        title: 'WPC Authorization',
        slug: '',
        description: '',
        fields: FIELDS,
        settings: {},
        status: 'active',
      }),
    )
    expect(form.slug).toBe('wpc-authorization')
    await expect(
      withStore(app, storeId, (tx) =>
        createCustomForm(tx, storeId, {
          title: 'Other',
          slug: 'wpc-authorization',
          description: '',
          fields: [],
          settings: {},
          status: 'draft',
        }),
      ),
    ).rejects.toThrow('already uses this link')

    const id = await withStore(app, storeId, async (tx) => {
      const live = await publicFormBySlug(tx, 'wpc-authorization')
      if (!live) throw new Error('form not found')
      return saveSubmission(
        tx,
        storeId,
        live,
        {
          data: { company_name: 'Acme', contact_person_name: 'Li', contact_email: 'li@acme.cn' },
          files: [pdf('rf_test_report_pdf', 20)],
          ip: '1.2.3.4',
        },
        storage,
      )
    })

    const [path] = [...storage.files.keys()]
    expect(path).toMatch(new RegExp(`^stores/${storeId}/private/forms/${form.id}/.+\\.pdf$`))
    await withStore(app, storeId, async (tx) => {
      const [row] = await listSubmissions(tx, form.id)
      expect(row?.submitterName).toBe('Li')
      expect(row?.files[0]).toMatchObject({ key: 'rf_test_report_pdf', filename: 'report.pdf' })
      expect((await submissionFile(tx, id, 0, storage))?.bytes.byteLength).toBe(20)
      expect((await listCustomForms(tx))[0]?.submissions).toBe(1)
    })
    const events = await owner
      .select()
      .from(outboxEvent)
      .where(eq(outboxEvent.type, 'forms.submission_received'))
    expect(events).toHaveLength(1)

    // Closed: still found (the page says so), a draft is not.
    await withStore(app, storeId, (tx) =>
      updateCustomForm(tx, form.id, {
        title: form.title,
        slug: form.slug,
        description: '',
        fields: form.fields,
        settings: form.settings,
        status: 'draft',
      }),
    )
    expect(await withStore(app, storeId, (tx) => publicFormBySlug(tx, form.slug))).toBeNull()
  })
})
