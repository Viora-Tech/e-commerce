import { isUnsure } from './api-error'
import { carrierVariant, type GalleryProduct, needsWebSignIn } from './photo-rules'

type Upload = { url: string; headers: Record<string, string> }

/** The server calls one photo needs, handed in so the order and the retries can be tested. */
export type PhotoCalls = {
  presign: () => Promise<{ mediaId: string; upload: Upload }>
  /** Sends the file; `onProgress` gets 0 to 1. */
  send: (upload: Upload, onProgress: (part: number) => void) => Promise<void>
  confirm: (mediaId: string) => Promise<unknown>
  /** The server already has this file confirmed. */
  isConfirmed: (mediaId: string) => Promise<boolean>
  readProduct: () => Promise<GalleryProduct | null>
  setVariantImages: (variantId: string, mediaIds: string[]) => Promise<unknown>
}

/** `webOnly`: see needsWebSignIn. `noPlace`: the product is gone or has no variant to use. */
export type PhotoStop = 'webOnly' | 'noPlace'

/** A stop that trying again does not change. */
export class PhotoStopped extends Error {
  readonly reason: PhotoStop
  constructor(reason: PhotoStop) {
    super(reason)
    this.reason = reason
  }
}

/**
 * Adds one photo to the end of a product's gallery, the way the admin uploads: reserve, send to the
 * storage, confirm, then put it on the product. `run` again after a failure goes on from where it
 * stopped and asks the server what it already has, so a lost answer never adds the photo twice.
 *
 * The admin saves the whole product form to add a photo. From a phone that would also write back
 * every price and setting as it was read, so this uses `products.setVariantImages` instead: it adds
 * a new file to the end of the product's gallery and touches nothing else. The variant it went
 * through then gets its own photos back as they were.
 */
export function photoJob(calls: PhotoCalls) {
  let mediaId: string | null = null
  let asked = false
  let confirmed = false

  const store = async (onProgress: (part: number) => void): Promise<string> => {
    if (mediaId) return mediaId
    const ticket = await calls.presign()
    if (needsWebSignIn(ticket.upload.url)) throw new PhotoStopped('webOnly')
    // A failed send starts again with a new address: the old one runs out after a while.
    await calls.send(ticket.upload, onProgress)
    mediaId = ticket.mediaId
    return mediaId
  }

  const confirm = async (id: string) => {
    if (confirmed) return
    if (!asked || !(await calls.isConfirmed(id))) {
      asked = true
      try {
        await calls.confirm(id)
      } catch (err) {
        // Refused: the stored file is no good, so the next try sends it again.
        if (!isUnsure(err)) {
          mediaId = null
          asked = false
        }
        throw err
      }
    }
    confirmed = true
  }

  const attach = async (id: string) => {
    const product = await calls.readProduct()
    const carrier = product ? carrierVariant(product, id) : undefined
    if (!product || !carrier) throw new PhotoStopped('noPlace')
    const own = carrier.mediaIds.filter((m) => m !== id)
    const listed = product.images.some((i) => i.id === id)
    if (!listed) await calls.setVariantImages(carrier.id, [...own, id])
    if (!listed || carrier.mediaIds.includes(id)) await calls.setVariantImages(carrier.id, own)
  }

  return {
    async run(onProgress: (part: number) => void): Promise<void> {
      const id = await store(onProgress)
      onProgress(1)
      await confirm(id)
      await attach(id)
    },
  }
}

export type PhotoJob = ReturnType<typeof photoJob>
