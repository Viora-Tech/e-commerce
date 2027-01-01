'use client'

import type { Theme } from '@commerce/core/theme'
import { cn } from '@commerce/ui/lib/utils'
import { useState } from 'react'
import { themesContent } from '@/data/themes'
import { useCopy } from '@/hooks/use-copy'
import { useShownPicture } from '@/lib/use-shown-picture'
import ThemeSwatch from './theme-swatch'

type ThemeCoverPictureProps = {
  name: string
  settings: Theme
  /**
   * The home page picture Customize took on Save; a swatch in the theme's colours until then, or
   * when the stored picture is blank.
   */
  picture: string | null
  /** The saved home page's first picture (the hero's poster), shown while there is no screenshot. */
  cover?: string | null | undefined
  /** Every cover candidate, best first: the next one shows when a picture fails to load. */
  covers?: readonly string[] | undefined
  /** Sizes the box (aspect and width); the picture fills it. */
  className?: string
  /** The swatch's padding: big on the live card, small on a draft row. */
  swatchClassName?: string
}

/**
 * A theme's picture filling its box, as Shopify's theme screenshots: the home page screenshot,
 * else the hero's poster (each candidate in turn when one fails to load), else a swatch drawn in
 * the theme's colours. Never a broken image.
 */
export default function ThemeCoverPicture({
  name,
  settings,
  picture: stored,
  cover = null,
  covers = [],
  className,
  swatchClassName,
}: ThemeCoverPictureProps) {
  // Hooks
  const copy = useCopy(themesContent.library)
  const shown = useShownPicture(stored)
  // Addresses that failed to load (a file missing from storage, a host that cannot serve it
  // here): each one drops to the next picture.
  const [failed, setFailed] = useState<readonly string[]>([])

  // Event handlers
  const handleError = (src: string) => {
    console.warn('Theme picture did not load, showing the next one:', src)
    setFailed((list) => (list.includes(src) ? list : [...list, src]))
  }
  // A picture that failed while the page was still loading (before React attached onError)
  // never fires the event again: it is complete with no size, so treat it as failed here.
  const handlePictureRef = (img: HTMLImageElement | null) => {
    if (img?.complete && img.naturalWidth === 0 && img.getAttribute('src')) {
      handleError(img.getAttribute('src') ?? '')
    }
  }

  // Render logic
  const shot = shown && !failed.includes(shown) ? shown : null
  const usableCover =
    [cover, ...covers].find((c): c is string => Boolean(c) && !failed.includes(c as string)) ?? null
  const src = shot ?? usableCover
  const hint = !shot && usableCover ? copy.coverHint : copy.pictureHint

  return (
    <span className={cn('relative block overflow-hidden bg-muted', className)}>
      {src ? (
        // biome-ignore lint/performance/noImgElement: a small stored webp from the store's storage.
        <img
          src={src}
          alt={copy.thumbnail(name)}
          title={hint}
          ref={handlePictureRef}
          onError={() => handleError(src)}
          loading="lazy"
          decoding="async"
          className={cn('size-full object-cover', shot && 'object-top')}
        />
      ) : (
        <span role="img" aria-label={copy.thumbnail(name)} title={hint}>
          <ThemeSwatch
            theme={settings}
            name={name}
            className={cn('absolute inset-0 border-0', swatchClassName)}
          />
        </span>
      )}
    </span>
  )
}
