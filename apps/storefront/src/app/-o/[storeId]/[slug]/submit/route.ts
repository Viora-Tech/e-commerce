import { submitCustomForm } from '@/lib/custom-form-view'
import { withEvlog } from '@/lib/request-log'

type Ctx = { params: Promise<{ storeId: string; slug: string }> }

/** A post from a built form (`/forms/<slug>/submit`): answers and files as multipart; JSON back. */
export const POST = withEvlog(async (request: Request, ctx: Ctx) => {
  const { storeId, slug } = await ctx.params
  const result = await submitCustomForm(storeId, slug, request)
  const status = result.ok ? 200 : result.error === 'limited' ? 429 : 422
  return Response.json(result, { status })
})
