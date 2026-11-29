'use client'

import { ImageIcon } from '@commerce/ui/icons'
import { cn } from '@commerce/ui/lib/utils'
import FallbackImage from '@/components/layout/fallback-image'
import { socialComposeContent } from '@/data/social-compose'
import { useCopy } from '@/hooks/use-copy'
import HelpTip from './help-tip'

type Picture = { id: string; url: string }

type ProductPicturePickerProps = {
  /** The product's pictures, in the product's order. */
  images: readonly Picture[]
  /** The picked ones, in the order they were tapped. */
  value: readonly Picture[]
  onChange: (value: Picture[]) => void
}

/** The most pictures a post can carry (an Instagram or Facebook carousel). */
const MAX = 10

/**
 * The product's pictures as small tiles: a tap adds a picture (its number shows the order it goes
 * out in), another tap takes it out.
 */
export default function ProductPicturePicker({
  images,
  value,
  onChange,
}: ProductPicturePickerProps) {
  // Hooks
  const { composer: c } = useCopy(socialComposeContent)

  // Event handlers
  const handleToggle = (picture: Picture) => {
    if (value.some((v) => v.id === picture.id)) onChange(value.filter((v) => v.id !== picture.id))
    else if (value.length < MAX) onChange([...value, picture])
  }

  // Render logic
  return (
    <div className="flex flex-col gap-2">
      <span className="flex items-center gap-1.5">
        <span className="text-body font-semibold text-ink-strong">{c.pictures}</span>
        <HelpTip help={c.picturesHelp} label={c.picturesAbout} />
      </span>
      {images.length === 0 ? (
        <p className="text-caption text-muted-foreground">{c.noPictures}</p>
      ) : (
        <ul className="flex flex-wrap gap-2">
          {images.map((picture, i) => {
            const order = value.findIndex((v) => v.id === picture.id)
            const picked = order >= 0
            return (
              <li key={picture.id}>
                <button
                  type="button"
                  aria-pressed={picked}
                  aria-label={c.pictureN(i + 1)}
                  onClick={() => handleToggle(picture)}
                  className={cn(
                    'relative flex size-16 items-center justify-center overflow-hidden rounded-md border bg-muted text-muted-foreground transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
                    picked
                      ? 'border-primary ring-2 ring-primary'
                      : 'border-border opacity-70 hover:opacity-100',
                  )}
                >
                  <FallbackImage
                    src={picture.url}
                    className="size-full object-cover"
                    fallback={<ImageIcon className="size-5" aria-hidden />}
                  />
                  {picked ? (
                    <span className="absolute top-1 right-1 flex size-5 items-center justify-center rounded-full bg-primary text-caption font-medium text-primary-foreground tabular-nums">
                      {order + 1}
                    </span>
                  ) : null}
                </button>
              </li>
            )
          })}
        </ul>
      )}
    </div>
  )
}
