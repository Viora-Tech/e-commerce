/**
 * The server's own limits for a product photo, checked before anything is sent. The server checks
 * them again: IMAGE_MAX_UPLOAD_BYTES and ALLOWED_CONTENT_TYPES in packages/storage/src/keys.ts,
 * and 50 files in a product's gallery (`mediaIds` in packages/core/src/catalog/schemas.ts).
 */
export const PHOTO_MAX_BYTES = 10 * 1024 * 1024
export const GALLERY_MAX = 50

/** Most images one variant holds (VARIANT_MEDIA_MAX in core). */
const VARIANT_PHOTOS_MAX = 50

const startsWith = (bytes: Uint8Array, text: string, at = 0) =>
  [...text].every((ch, i) => bytes[at + i] === ch.charCodeAt(0))

/**
 * The type the file really is, read from its first 12 bytes; null for one the server does not take
 * (HEIC too). The picker's own `mimeType` is not used: on Android it names the original even when
 * the copy it hands over was made into a JPEG, and the storage refuses a type that does not match.
 */
export function photoType(head: Uint8Array): string | null {
  if (head[0] === 0xff && head[1] === 0xd8 && head[2] === 0xff) return 'image/jpeg'
  if (head[0] === 0x89 && startsWith(head, 'PNG', 1)) return 'image/png'
  if (startsWith(head, 'GIF8')) return 'image/gif'
  if (startsWith(head, 'RIFF') && startsWith(head, 'WEBP', 8)) return 'image/webp'
  if (startsWith(head, 'ftypavif', 4)) return 'image/avif'
  return null
}

export type PhotoProblem = 'type' | 'size'

export function photoProblem(type: string | null, size: number): PhotoProblem | null {
  if (!type || size <= 0) return 'type'
  return size > PHOTO_MAX_BYTES ? 'size' : null
}

/**
 * The store keeps its files on the server's own disk: that upload address takes only the web
 * admin's cookie sign-in, never the app's token (apps/admin/src/app/api/uploads/route.ts).
 * Cloud storage hands out a signed address that needs no sign-in.
 */
export function needsWebSignIn(uploadUrl: string): boolean {
  return /^https?:\/\/[^/]+\/api\/uploads(\?|$)/.test(uploadUrl)
}

export type GalleryProduct = {
  images: { id: string }[]
  variants: { id: string; mediaIds: string[] }[]
}

/**
 * The variant a new photo is put on the product through (see photo-upload.ts). One that already
 * shows the new photo comes first (an earlier try stopped half way), then one with photos of its
 * own, so its main photo never changes in between.
 */
export function carrierVariant(product: GalleryProduct, mediaId: string) {
  const open = product.variants.filter((v) => v.mediaIds.length < VARIANT_PHOTOS_MAX)
  return (
    product.variants.find((v) => v.mediaIds.includes(mediaId)) ??
    open.find((v) => v.mediaIds.length > 0) ??
    open[0]
  )
}
