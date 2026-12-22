/*
 * What a claim may carry, checked in the browser and again on the server. These limits are the
 * claim's own; the account return form checks `RETURN_PHOTO_MAX_BYTES` (also 2 MB) from storage.
 */

export const CLAIM_PHOTOS = 3
export const CLAIM_VIDEO_SECONDS = 30
export const CLAIM_PHOTO_MAX_BYTES = 2 * 1024 * 1024
export const CLAIM_VIDEO_MAX_BYTES = 10 * 1024 * 1024
/** Files up to this size go through the shop's own server; a bigger video goes to storage itself. */
export const CLAIM_RELAY_MAX_BYTES = 9 * 1024 * 1024
/** A file too big to upload can be shared as a link instead (Google Drive, YouTube...). */
export const CLAIM_LINKS = 3
export const CLAIM_LINK_MAX_LENGTH = 500

export const CLAIM_PHOTO_TYPES: Record<string, string> = {
  'image/jpeg': 'jpg',
  'image/png': 'png',
  'image/webp': 'webp',
}
export const CLAIM_VIDEO_TYPES: Record<string, string> = {
  'video/mp4': 'mp4',
  'video/quicktime': 'mov',
}

export type ClaimFileError = 'photoType' | 'photoSize' | 'videoSize'

/** Why a file is refused, or the name ending it is saved with. */
export function checkClaimFile(file: {
  type: string
  size: number
}): { ok: true; video: boolean; ext: string } | { ok: false; error: ClaimFileError } {
  const type = file.type.toLowerCase()
  const photo = CLAIM_PHOTO_TYPES[type]
  const video = CLAIM_VIDEO_TYPES[type]
  if (photo) {
    return file.size > 0 && file.size <= CLAIM_PHOTO_MAX_BYTES
      ? { ok: true, video: false, ext: photo }
      : { ok: false, error: 'photoSize' }
  }
  if (video) {
    return file.size > 0 && file.size <= CLAIM_VIDEO_MAX_BYTES
      ? { ok: true, video: true, ext: video }
      : { ok: false, error: 'videoSize' }
  }
  return { ok: false, error: 'photoType' }
}

/** "4.2 MB": one decimal under 10 MB, whole numbers above. */
export function fileSizeLabel(bytes: number): string {
  const mb = bytes / (1024 * 1024)
  if (mb < 0.1) return `${Math.max(1, Math.round(bytes / 1024))} KB`
  return `${mb < 10 ? mb.toFixed(1) : Math.round(mb)} MB`
}

/** An http(s) address the shopper pasted, trimmed; null when it is not one. */
export function claimLink(raw: string): string | null {
  const text = raw.trim()
  if (!text || text.length > CLAIM_LINK_MAX_LENGTH) return null
  try {
    const url = new URL(text)
    if (url.protocol !== 'https:' && url.protocol !== 'http:') return null
    return url.hostname.includes('.') ? url.toString() : null
  } catch {
    return null
  }
}

/** The links kept with a claim: valid ones only, no repeats, at most `CLAIM_LINKS`. */
export function cleanClaimLinks(list: readonly string[] | null | undefined): string[] {
  const kept: string[] = []
  for (const raw of list ?? []) {
    const url = typeof raw === 'string' ? claimLink(raw) : null
    if (url && !kept.includes(url)) kept.push(url)
    if (kept.length >= CLAIM_LINKS) break
  }
  return kept
}

/** The shortest "Tell us more" a claim takes. */
export const CLAIM_NOTE_MIN = 10

/** What the store asks for as proof (Settings → Returns → Warranty claims). */
export type ClaimProof = { photos: boolean; video: boolean }

export type ClaimGap = 'item' | 'problem' | 'note' | 'media' | 'serial'

/**
 * The parts of a claim still missing, in the order they sit on the form. A link counts for a
 * photo or a video: it is how a shopper sends a file that was too big to upload.
 */
export function claimGaps(claim: {
  lineId: string | null
  problem: string | null
  note: string
  askSerial: boolean
  serial: string
  photos: number
  video: boolean
  links: number
  proof: ClaimProof
}): ClaimGap[] {
  const gaps: ClaimGap[] = []
  if (!claim.lineId) gaps.push('item')
  if (!claim.problem) gaps.push('problem')
  if (claim.note.trim().length < CLAIM_NOTE_MIN) gaps.push('note')
  const linked = claim.links > 0
  const noPhotos = claim.proof.photos && claim.photos === 0 && !linked
  const noVideo = claim.proof.video && !claim.video && !linked
  if (noPhotos || noVideo) gaps.push('media')
  if (claim.askSerial && !claim.serial.trim()) gaps.push('serial')
  return gaps
}
