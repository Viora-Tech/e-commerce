'use client'

import { useEffect, useState } from 'react'
import { imageFileName } from '@/lib/customize-image-file'

type ImageFileLineProps = { url: string }

type Size = { url: string; width: number; height: number }

/** "hero-1.jpg · 2400 × 1200" under a picture setting's picture: the original file's own size. */
export default function ImageFileLine({ url }: ImageFileLineProps) {
  // Hooks
  const [size, setSize] = useState<Size | null>(null)
  useEffect(() => {
    const img = new Image()
    img.onload = () => {
      if (img.naturalWidth > 0) setSize({ url, width: img.naturalWidth, height: img.naturalHeight })
    }
    img.src = url
    return () => {
      img.onload = null
    }
  }, [url])

  // Render logic
  const name = imageFileName(url)
  // The last picture's size is not this one's while it loads.
  const shown = size?.url === url ? ` · ${size.width} × ${size.height}` : ''
  return (
    <p className="min-w-0 flex-1 truncate text-xs text-muted-foreground tabular-nums" title={name}>
      {name}
      {shown}
    </p>
  )
}
