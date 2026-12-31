import { submitCustomForm } from '@/lib/custom-form-view'
import { withEvlog } from '@/lib/request-log'
import { customFormFromRust } from '@/lib/storefront-rs/forms'

type Ctx = { params: Promise<{ storeId: string; slug: string }> }

/** A post from a built form (`/forms/<slug>/submit`): answers and files as multipart; JSON back. */
export const POST = withEvlog(async (request: Request, ctx: Ctx) => {
  const { storeId, slug } = await ctx.params
  // `STOREFRONT_RS_ACTIONS=forms`: the Rust server checks and keeps it; null means Next does.
  const rust = await customFormFromRust(storeId, slug, request)
  if (rust) return rust
  const result = await submitCustomForm(storeId, slug, request)
  const status = result.ok ? 200 : result.error === 'limited' ? 429 : 422
  return Response.json(result, { status })
})
