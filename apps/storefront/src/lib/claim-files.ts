import 'server-only'

import { settingsSecret } from '@commerce/config'
import { storageForStore } from '@commerce/core'
import { registriesForStore } from '@commerce/core/registries'
import { aftercareContent } from '@/data/aftercare'
import { checkClaimFile } from './claim-file-rules'
import { currentCustomer } from './customer-session'
import { rateLimited } from './rate-limit'
import { requestStoreId } from './request-store'
import { returnsCookieOrder } from './returns-session'
import { inStore } from './store-context'

/* Photos and the video of a warranty claim or return. Only a signed-in shopper, or a browser
 * holding the "Return or claim" cookie for one of this store's orders, can add one; the store is
 * the one the hostname resolved to. Files sit in the same folder as return photos. */

const errors = aftercareContent.errors
const FILE_RULE = { limit: 12, windowMs: 10 * 60 * 1000 }

export type ClaimFileResult = { ok: true; url: string } | { ok: false; error: string }

export const claimFolder = (storeId: string) => `stores/${storeId}/returns/`

export const claimStorage = (storeId: string) =>
  inStore(storeId, async (tx) =>
    storageForStore(tx, storeId, (await registriesForStore(tx, storeId)).storage, settingsSecret()),
  )

/** Signed in (or proved one order), and not adding files faster than a person would. */
export async function claimFileGate(storeId: string): Promise<string | null> {
  const me = await currentCustomer(storeId)
  const orderId = me ? null : await returnsCookieOrder('access', storeId)
  if (!me && !orderId) return errors.generic
  return (await rateLimited('return-photo:customer', me?.id ?? `order:${orderId}`, FILE_RULE)).ok
    ? null
    : errors.rateLimited
}

/** One file sent through the shop's server. */
export async function saveClaimFile(request: Request): Promise<ClaimFileResult> {
  const storeId = await requestStoreId()
  const refused = await claimFileGate(storeId)
  if (refused) return { ok: false, error: refused }
  const file = (await request.formData().catch(() => null))?.get('file')
  if (!(file instanceof Blob)) return { ok: false, error: errors.uploadFailed }
  const check = checkClaimFile(file)
  if (!check.ok) return { ok: false, error: errors[check.error] }
  try {
    const storage = await claimStorage(storeId)
    const key = `${claimFolder(storeId)}${crypto.randomUUID()}.${check.ext}`
    await storage.put({
      key,
      body: new Uint8Array(await file.arrayBuffer()),
      contentType: file.type,
    })
    return { ok: true, url: storage.publicUrl(key) }
  } catch {
    return { ok: false, error: errors.uploadFailed }
  }
}
