import { isUnsure } from './api-error'
import { needsWebSignIn } from './photo-rules'

type Upload = { url: string; headers: Record<string, string> }

/** The server calls one photo needs, handed in so the order and the retries can be tested. */
export type PhotoCalls = {
  presign: () => Promise<{ mediaId: string; upload: Upload }>
  /** Sends the file; `onProgress` gets 0 to 1. */
  send: (upload: Upload, onProgress: (part: number) => void) => Promise<void>
  confirm: (mediaId: string) => Promise<unknown>
  /** The server already has this file confirmed. */
  isConfirmed: (mediaId: string) => Promise<boolean>
  /** Puts the file last in the product's gallery; one already there is not added again. */
  addToProduct: (mediaId: string) => Promise<unknown>
}

/** A stop that trying again does not change: only the web admin can upload here (needsWebSignIn). */
export class PhotoStopped extends Error {}

/**
 * Adds one photo to the end of a product's gallery, the way the admin uploads: reserve, send to the
 * storage, confirm, then put it on the product. `run` again after a failure goes on from where it
 * stopped, and the server skips a photo the product already has, so a lost answer never adds it twice.
 *
 * The admin saves the whole product form to add a photo. From a phone that would also write back
 * every price and setting as it was read, so this uses `products.addImages`: one call, which adds
 * the photo to the end of the gallery and touches nothing else.
 */
export function photoJob(calls: PhotoCalls) {
  let mediaId: string | null = null
  let asked = false
  let confirmed = false

  const store = async (onProgress: (part: number) => void): Promise<string> => {
    if (mediaId) return mediaId
    const ticket = await calls.presign()
    if (needsWebSignIn(ticket.upload.url)) throw new PhotoStopped()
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

  return {
    async run(onProgress: (part: number) => void): Promise<void> {
      const id = await store(onProgress)
      onProgress(1)
      await confirm(id)
      await calls.addToProduct(id)
    },
  }
}

export type PhotoJob = ReturnType<typeof photoJob>
