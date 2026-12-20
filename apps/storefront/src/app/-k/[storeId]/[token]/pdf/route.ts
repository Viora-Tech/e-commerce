import { contractForToken, contractTimeLabel } from '@commerce/core'
import { contractFilename, renderContractToBuffer } from '@commerce/invoices/render'
import { CONTRACT_HEADERS } from '@/lib/contract-routing'
import { clientIp, rateLimited } from '@/lib/rate-limit'
import { inStore } from '@/lib/store-context'

type Params = { params: Promise<{ storeId: string; token: string }> }

const PDF_RULE = { limit: 20, windowMs: 10 * 60_000 }

/**
 * The contract to read later, or the signed copy once it is signed, as a PDF. The link is the
 * credential, as on the page. Not in the request log: the address holds the token.
 */
export async function GET(req: Request, { params }: Params) {
  const { storeId, token } = await params
  const ip = clientIp(req.headers)
  if (!(await rateLimited('contract-pdf:ip', `${storeId}:${ip}`, PDF_RULE)).ok) {
    return new Response('Too many tries. Please wait a few minutes.', { status: 429 })
  }
  const found = await inStore(storeId, async (tx) => {
    const ctx = { tx, storeId }
    const c = await contractForToken(ctx, token)
    return c ? { ...c, atLabel: c.signed ? await contractTimeLabel(ctx, c.signed.at) : '' } : null
  })
  if (!found) return new Response('Not found', { status: 404 })
  const { snapshot, sha256, signed, signedFrom, atLabel } = found
  const bytes = await renderContractToBuffer({
    snapshot,
    sha256,
    signed: signed
      ? {
          name: signed.name,
          signature: signed.signature,
          atLabel,
          ip: signedFrom?.ip ?? null,
          device: signedFrom?.device ?? null,
        }
      : null,
  })
  return new Response(bytes as Uint8Array<ArrayBuffer>, {
    headers: {
      'content-type': 'application/pdf',
      'content-disposition': `attachment; filename="${contractFilename(snapshot.name, signed !== null)}"`,
      ...Object.fromEntries(CONTRACT_HEADERS),
    },
  })
}
