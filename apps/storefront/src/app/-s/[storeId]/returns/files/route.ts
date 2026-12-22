import { saveClaimFile } from '@/lib/claim-files'
import { withEvlog } from '@/lib/request-log'

/**
 * One photo or short video for the public "Return or claim" page: from a signed-in shopper or a
 * browser holding that page's cookie for one order (`claimFileGate`). Answers are JSON.
 */
export const POST = withEvlog(async (request: Request) => {
  const result = await saveClaimFile(request)
  return Response.json(result, { status: result.ok ? 200 : 422 })
})
