import { ImageIcon, Video } from '@commerce/ui/icons'
import { cn } from '@commerce/ui/lib/utils'
import FallbackImage from '@/components/layout/fallback-image'

type PostThumbProps = {
  url: string | null
  video?: boolean
  className?: string
}

/** A post's first picture as a small square; a video, or a picture missing or failing to load, shows its icon. */
export default function PostThumb({ url, video = false, className }: PostThumbProps) {
  // Render logic
  const box = cn(
    'flex size-12 shrink-0 items-center justify-center overflow-hidden rounded-md border border-border bg-muted text-muted-foreground',
    className,
  )

  return (
    <span className={box}>
      {url && !video ? (
        <FallbackImage
          src={url}
          className="size-full object-cover"
          fallback={<ImageIcon className="size-5" aria-hidden />}
        />
      ) : video ? (
        <Video className="size-5" />
      ) : (
        <ImageIcon className="size-5" />
      )}
    </span>
  )
}
