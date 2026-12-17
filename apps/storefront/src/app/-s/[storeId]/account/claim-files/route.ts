import { saveClaimFile } from '@/lib/claim-files'
import { withEvlog } from '@/lib/request-log'

/** One photo or short video for a warranty claim, from a signed-in shopper. Answers are JSON. */
export const POST = withEvlog(async (request: Request) => {
  const result = await saveClaimFile(request)
  return Response.json(result, { status: result.ok ? 200 : 422 })
})
