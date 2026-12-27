import type { RecapSlide } from '@commerce/core/recap'

type PreviewThumbProps = {
  slide: RecapSlide
  label: string
  firstName: string | null
}

/** Imported Shopify photos can be 20 MB originals: ask their CDN for a small copy. */
function small(url: string): string {
  try {
    const u = new URL(url)
    if (u.hostname === 'cdn.shopify.com') u.searchParams.set('width', '240')
    return u.toString()
  } catch {
    return url
  }
}

/** A small phone-shaped picture of one slide: the recap's purple, its photo and its name. */
export default function PreviewThumb({ slide, label, firstName }: PreviewThumbProps) {
  // Render logic
  const image = 'image' in slide ? slide.image : null
  return (
    <div className="relative flex aspect-[9/16] w-[7.5rem] shrink-0 flex-col justify-end overflow-hidden rounded-lg bg-linear-to-b from-[#341a5a] via-[#140c22] to-[#08060c] p-2.5 text-[#f6f1e9]">
      <div className="absolute inset-x-2 top-2 flex gap-0.5">
        <span className="h-0.5 flex-1 rounded-full bg-white/80" />
        <span className="h-0.5 flex-1 rounded-full bg-white/25" />
        <span className="h-0.5 flex-1 rounded-full bg-white/25" />
      </div>
      {image ? (
        // biome-ignore lint/performance/noImgElement: a small product photo from the media library in a preview tile.
        <img
          src={small(image)}
          alt=""
          className="absolute inset-x-3 top-8 mx-auto h-[45%] w-auto object-contain"
        />
      ) : null}
      <p className="relative text-[0.5625rem] font-semibold uppercase tracking-[0.14em] text-[#f0c674]">
        {label}
      </p>
      {firstName && (slide.id === 'intro' || slide.id === 'thanks') ? (
        <p className="relative text-[0.75rem] font-bold leading-tight">{firstName}</p>
      ) : null}
    </div>
  )
}
