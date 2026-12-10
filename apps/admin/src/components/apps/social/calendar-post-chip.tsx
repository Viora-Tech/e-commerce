import { cn } from '@commerce/ui/lib/utils'
import Link from '@/components/layout/link'
import { routes } from '@/lib/routes'
import NetworkMark from './network-mark'
import PostThumb from './post-thumb'
import { CALENDAR_TONE, type SocialPost } from './social-types'

type CalendarPostChipProps = {
  post: SocialPost
  /** "14:30" in the merchant's clock. */
  time: string
  /** `card`: the week view's picture card; `line`: the month view's one-line chip. */
  variant: 'card' | 'line'
}

/** One post on the calendar, coloured by status (Predis's legend), opening the post. */
export default function CalendarPostChip({ post, time, variant }: CalendarPostChipProps) {
  // Render logic
  const href = routes.apps.page('social', 'posts', post.id)
  const tone = CALENDAR_TONE[post.status]
  const networks = [...new Set(post.targets.map((t) => t.network))]

  if (variant === 'line') {
    return (
      <Link
        href={href}
        className={cn(
          'flex items-center gap-1 truncate rounded-sm border-l-2 px-1.5 py-0.5 text-caption text-foreground hover:opacity-80',
          tone,
        )}
      >
        <span className="tabular-nums">{time}</span>
        <span className="min-w-0 truncate">{post.productTitle ?? post.caption}</span>
      </Link>
    )
  }

  return (
    <Link
      href={href}
      className={cn(
        'flex flex-col gap-1.5 rounded-md border-l-2 p-2 text-caption text-foreground transition-opacity hover:opacity-80',
        tone,
      )}
    >
      <span className="flex items-center justify-between gap-1">
        <span className="font-medium tabular-nums">{time}</span>
        <span className="flex items-center gap-0.5">
          {networks.map((n) => (
            <NetworkMark key={n ?? 'gone'} network={n} size={14} />
          ))}
        </span>
      </span>
      <PostThumb
        url={post.thumbUrl}
        video={post.thumbIsVideo}
        className="aspect-square size-auto w-full"
      />
      <span className="line-clamp-2">{post.productTitle ?? post.caption}</span>
    </Link>
  )
}
