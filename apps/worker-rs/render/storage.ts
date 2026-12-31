/**
 * A store's own storage for worker-rs (render.ts ops `storagePut`, `storageDelete`): the provider
 * resolved exactly as apps/worker/src/store-export.ts resolves it (`storageForStore` with the
 * store's `registriesForStore(..).storage` and SETTINGS_SECRET), then one `put` or `delete`.
 * The store export (src/jobs/store_export) builds its zip in Rust and stores it through here, so
 * the bucket code (local folder, R2, S3, an app's provider) is the TS code and never a copy.
 *   { op: 'storagePut', storeId, key, file, contentType } -> { ok } (file: a path worker-rs wrote)
 *   { op: 'storageDelete', storeId, key }                 -> { ok }
 */
import { readFile } from 'node:fs/promises'
import { storageForStore } from '../../../packages/core/src/media/settings.ts'
import { registriesForStore } from '../../../packages/core/src/plugins/registries.ts'
import { type Db, withStore } from '../../../packages/db/src/index.ts'

type StorageRequest = {
  op: 'storagePut' | 'storageDelete'
  storeId?: string
  key?: string
  file?: string
  contentType?: string
}

export async function storageOp(db: Db, req: StorageRequest): Promise<Record<string, unknown>> {
  const { storeId, key } = req
  if (!storeId || !key) throw new Error('storeId and key are required')
  const secret = process.env.SETTINGS_SECRET ?? ''
  const provider = await withStore(db, storeId, async (tx) =>
    storageForStore(tx, storeId, (await registriesForStore(tx, storeId)).storage, secret),
  )
  if (req.op === 'storagePut') {
    if (!req.file) throw new Error('file is required')
    const body = new Uint8Array(await readFile(req.file))
    await provider.put({ key, body, contentType: req.contentType ?? 'application/octet-stream' })
    return { ok: true }
  }
  await provider.delete(key)
  return { ok: true }
}
