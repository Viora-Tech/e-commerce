import { RETURN_PHOTO_MAX_BYTES } from '@commerce/storage/keys'

/** What a claim may carry, checked in the browser and again on the server. */
export const CLAIM_PHOTOS = 3
export const CLAIM_VIDEO_SECONDS = 30
export const CLAIM_VIDEO_MAX_BYTES = 60 * 1024 * 1024
/** Files up to this size go through the shop's own server; a bigger video goes to storage itself. */
export const CLAIM_RELAY_MAX_BYTES = 9 * 1024 * 1024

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
    return file.size > 0 && file.size <= RETURN_PHOTO_MAX_BYTES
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
