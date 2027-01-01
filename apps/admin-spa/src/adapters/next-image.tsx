import type { CSSProperties, ImgHTMLAttributes, Ref } from 'react'

type StaticImage = { src: string; width?: number; height?: number }

type NextImageProps = Omit<ImgHTMLAttributes<HTMLImageElement>, 'src'> & {
  src: string | StaticImage
  fill?: boolean
  priority?: boolean
  preload?: boolean
  quality?: number | string
  unoptimized?: boolean
  placeholder?: string
  blurDataURL?: string
  loader?: unknown
  overrideSrc?: string
  ref?: Ref<HTMLImageElement>
}

const FILL: CSSProperties = { position: 'absolute', inset: 0, width: '100%', height: '100%' }

/**
 * `next/image` for the SPA: a plain lazy `<img>`. The admin shows small thumbnails that the
 * media pipeline already sized; there is no image server in a static build. It also stands in for
 * the admin's own picture wrapper, `@/components/layout/app-image` (swapped in vite.config.ts and
 * tsconfig.json), which shared screens import instead of `next/image`.
 */
export default function NextImage({
  src,
  fill,
  priority,
  preload,
  quality: _quality,
  unoptimized: _unoptimized,
  placeholder: _placeholder,
  blurDataURL: _blur,
  loader: _loader,
  overrideSrc,
  style,
  alt,
  ...props
}: NextImageProps) {
  // Render logic
  const url = overrideSrc ?? (typeof src === 'string' ? src : src.src)
  const eager = priority || preload
  return (
    <img
      src={url}
      alt={alt ?? ''}
      loading={eager ? 'eager' : 'lazy'}
      decoding="async"
      fetchPriority={eager ? 'high' : undefined}
      style={fill ? { ...FILL, ...style } : style}
      {...props}
    />
  )
}
