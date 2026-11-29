/** SOURCE OF TRUTH: social post picture — WHAT: any stored image becomes a 1080 px JPEG at 4:5 or 1:1, padded with white rather than cut / WHY: Instagram takes JPEG only and refuses other shapes; shop photos on white look right padded */
import sharp from 'sharp'
import { LIMIT_INPUT_PIXELS } from './pipeline'

export type SocialCrop = 'portrait' | 'square'

/** Instagram's feed sizes: 4:5 portrait (the most room in the feed) and 1:1 square. */
export const SOCIAL_SIZES: Record<SocialCrop, { width: number; height: number }> = {
  portrait: { width: 1080, height: 1350 },
  square: { width: 1080, height: 1080 },
}

/**
 * Fit the picture inside the frame (never upscaled past it), pad the rest white, flatten any
 * transparency onto white and write a progressive JPEG at quality 88. Only the first frame of
 * an animated image is used.
 */
export async function socialJpeg(bytes: Uint8Array, crop: SocialCrop): Promise<Uint8Array> {
  const size = SOCIAL_SIZES[crop]
  const out = await sharp(bytes, { limitInputPixels: LIMIT_INPUT_PIXELS, animated: false })
    .rotate()
    .resize({
      width: size.width,
      height: size.height,
      fit: 'contain',
      background: { r: 255, g: 255, b: 255, alpha: 1 },
    })
    .flatten({ background: { r: 255, g: 255, b: 255 } })
    .jpeg({ quality: 88, progressive: true, mozjpeg: true })
    .toBuffer()
  return new Uint8Array(out)
}

/** The bucket key of one picture's copy; the same media and shape is made once. */
export const socialJpegKey = (storeId: string, mediaId: string, crop: SocialCrop) =>
  `stores/${storeId}/social/${mediaId}-${crop}.jpg`
