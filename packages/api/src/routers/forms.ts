import { documentStorage, permissions } from '@commerce/core'
import type { StoreTx } from '@commerce/db'
import {
  createCustomForm,
  DEFAULT_SETTINGS,
  deleteCustomForm,
  FORM_FIELD_TYPES,
  FORM_STATUSES,
  FORMS_ID,
  FormError,
  getCustomForm,
  listContactMessages,
  listCustomForms,
  listSubmissions,
  messageText,
  submissionFile,
  submissionsCsv,
  updateCustomForm,
} from '@commerce/plugin-forms/server'
import { ORPCError } from '@orpc/server'
import { z } from 'zod'
import { can } from '../procedures'
import { getStoreApps } from '../services/apps.service'

type Ctx = { tx: StoreTx; scope: { storeId: string } }

async function requireInstalled(context: Ctx) {
  const apps = await getStoreApps(context.tx, context.scope.storeId)
  if (!apps.installed.includes(FORMS_ID)) {
    throw new ORPCError('PRECONDITION_FAILED', { message: 'Install the Forms app first' })
  }
}

/** A refusal from the Forms app, in its own words; anything else stays a server error. */
async function friendly<T>(run: () => Promise<T>): Promise<T> {
  try {
    return await run()
  } catch (err) {
    if (err instanceof FormError) {
      throw new ORPCError(err.code === 'NOT_FOUND' ? 'NOT_FOUND' : 'BAD_REQUEST', {
        message: err.message,
      })
    }
    throw err
  }
}

const byId = z.object({ id: z.uuid() })

/** The builder's save; `cleanFields`/`cleanSettings` in the app check the details again. */
const FormSchema = z.object({
  title: z.string().max(200),
  slug: z.string().max(100),
  description: z.string().max(4000),
  status: z.enum(FORM_STATUSES),
  fields: z
    .array(
      z.object({
        key: z.string().max(100),
        label: z.string().max(200),
        type: z.enum(FORM_FIELD_TYPES),
        placeholder: z.string().max(400).optional(),
        help: z.string().max(600).optional(),
        required: z.boolean().optional(),
        options: z.array(z.string().max(200)).max(60).optional(),
        maxFiles: z.number().int().min(1).max(10).optional(),
        maxFileMb: z.number().int().min(1).max(20).optional(),
      }),
    )
    .max(60),
  settings: z.object({
    submitLabel: z.string().max(80),
    successMessage: z.string().max(1000),
    notifyEmail: z.string().max(254),
  }),
})

const storageOf = (context: Ctx) => documentStorage(context.tx, context.scope.storeId)

export const formsRouter = {
  submissions: {
    /** The latest messages from the theme's contact and advice forms, newest first. */
    list: can(permissions.CUSTOMERS_READ).handler(async ({ context }) => {
      await requireInstalled(context)
      const rows = await listContactMessages(context.tx)
      return rows.map((r) => ({
        id: r.id,
        name: r.name,
        email: r.email,
        phone: r.phone,
        text: messageText(r),
        path: r.path,
        createdAt: r.createdAt,
      }))
    }),
  },

  /** Forms the merchant builds and shares as `/forms/<slug>`. */
  custom: {
    list: can(permissions.CUSTOMERS_READ).handler(async ({ context }) => {
      await requireInstalled(context)
      const rows = await listCustomForms(context.tx)
      return rows.map((f) => ({
        id: f.id,
        title: f.title,
        slug: f.slug,
        status: f.status,
        submissions: f.submissions,
        createdAt: f.createdAt,
      }))
    }),

    get: can(permissions.CUSTOMERS_READ)
      .input(byId)
      .handler(async ({ context, input }) => {
        await requireInstalled(context)
        const form = await getCustomForm(context.tx, input.id)
        if (!form) throw new ORPCError('NOT_FOUND', { message: 'Form not found' })
        return form
      }),

    /** A new draft with a title only; the builder opens on it. */
    create: can(permissions.CUSTOMERS_WRITE)
      .input(z.object({ title: z.string().min(1).max(200) }))
      .handler(async ({ context, input }) => {
        await requireInstalled(context)
        return friendly(() =>
          createCustomForm(context.tx, context.scope.storeId, {
            title: input.title,
            slug: '',
            description: '',
            fields: [],
            settings: DEFAULT_SETTINGS,
            status: 'draft',
          }),
        )
      }),

    update: can(permissions.CUSTOMERS_WRITE)
      .input(FormSchema.extend({ id: z.uuid() }))
      .handler(async ({ context, input }) => {
        await requireInstalled(context)
        const { id, ...form } = input
        return friendly(() => updateCustomForm(context.tx, id, form))
      }),

    /** The form, every submission and their uploaded files. */
    delete: can(permissions.CUSTOMERS_WRITE)
      .input(byId)
      .handler(async ({ context, input }) => {
        await requireInstalled(context)
        const storage = await storageOf(context).catch(() => null)
        await friendly(() => deleteCustomForm(context.tx, input.id, storage))
        return { ok: true as const }
      }),

    submissions: can(permissions.CUSTOMERS_READ)
      .input(byId)
      .handler(async ({ context, input }) => {
        await requireInstalled(context)
        const rows = await listSubmissions(context.tx, input.id)
        return rows.map((r) => ({
          id: r.id,
          submitterName: r.submitterName,
          submitterEmail: r.submitterEmail,
          data: r.data,
          files: r.files.map((f, index) => ({
            index,
            key: f.key,
            filename: f.filename,
            size: f.size,
          })),
          createdAt: r.createdAt,
        }))
      }),

    /** Every submission of a form as a CSV file. */
    exportCsv: can(permissions.CUSTOMERS_READ)
      .input(byId)
      .handler(async ({ context, input }) => {
        await requireInstalled(context)
        const form = await getCustomForm(context.tx, input.id)
        if (!form) throw new ORPCError('NOT_FOUND', { message: 'Form not found' })
        const csv = submissionsCsv(form.fields, await listSubmissions(context.tx, form.id, 10_000))
        return new File([`\uFEFF${csv}`], `${form.slug}-submissions.csv`, {
          type: 'text/csv;charset=utf-8',
        })
      }),

    /** One uploaded file, from private storage. Never a public link. */
    file: can(permissions.CUSTOMERS_READ)
      .input(z.object({ submissionId: z.uuid(), index: z.number().int().min(0).max(100) }))
      .handler(async ({ context, input }) => {
        await requireInstalled(context)
        const f = await submissionFile(
          context.tx,
          input.submissionId,
          input.index,
          await storageOf(context),
        )
        if (!f) throw new ORPCError('NOT_FOUND', { message: 'File not found' })
        return new File([f.bytes as Uint8Array<ArrayBuffer>], f.name, { type: f.type })
      }),
  },
}
