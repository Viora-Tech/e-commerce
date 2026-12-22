import { aftercareContent } from '@/data/aftercare'
import { startClaimVideoAction } from './aftercare-actions'
import { CLAIM_RELAY_MAX_BYTES, CLAIM_VIDEO_SECONDS, checkClaimFile } from './claim-file-rules'

const errors = aftercareContent.errors

export type ClaimFile = { url: string; video: boolean }

/** A phone often records a moment past the limit; that is fine. */
const SPARE_SECONDS = 2

/** How long a picked video runs; null when the browser cannot read it. */
function videoSeconds(file: File): Promise<number | null> {
  return new Promise((resolve) => {
    const url = URL.createObjectURL(file)
    const el = document.createElement('video')
    const finish = (seconds: number | null) => {
      URL.revokeObjectURL(url)
      resolve(seconds)
    }
    el.preload = 'metadata'
    el.onloadedmetadata = () => finish(Number.isFinite(el.duration) ? el.duration : null)
    el.onerror = () => finish(null)
    el.src = url
  })
}

/**
 * Saves one photo or video of a claim and resolves where it is kept. Throws a line the shopper
 * can read. Small files go through the shop; a bigger video goes straight to storage.
 */
export async function uploadClaimFile(
  file: File,
  /** The route small files go through: the account's, or the public returns page's. */
  endpoint = '/account/claim-files',
): Promise<ClaimFile> {
  const check = checkClaimFile(file)
  if (!check.ok) throw new Error(errors[check.error])
  if (check.video) {
    const seconds = await videoSeconds(file)
    if (seconds !== null && seconds > CLAIM_VIDEO_SECONDS + SPARE_SECONDS) {
      throw new Error(errors.videoLength)
    }
  }
  if (file.size > CLAIM_RELAY_MAX_BYTES) {
    const ticket = await startClaimVideoAction({ type: file.type, size: file.size })
    if (!ticket.ok) throw new Error(ticket.error)
    const sent = await fetch(ticket.upload.url, {
      method: 'PUT',
      headers: ticket.upload.headers,
      body: file,
    }).catch(() => null)
    if (!sent?.ok) throw new Error(errors.videoFailed)
    return { url: ticket.url, video: true }
  }
  const form = new FormData()
  form.set('file', file)
  const res = await fetch(endpoint, { method: 'POST', body: form }).catch(() => null)
  const saved = (await res?.json().catch(() => null)) as
    | { ok: true; url: string }
    | { ok: false; error: string }
    | null
  if (!saved?.ok) throw new Error(saved?.error ?? errors.uploadFailed)
  return { url: saved.url, video: check.video }
}
