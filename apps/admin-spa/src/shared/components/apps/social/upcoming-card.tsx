'use client'

import { Button } from '@commerce/ui/shadcn/button'
import DataCard from '@/components/layout/data-card'
import Link from '@/components/layout/link'
import StatusChip from '@/components/layout/status-chip'
import { socialContent } from '@/data/social'
import { useCopy, useLocale } from '@/hooks/use-copy'
import { formatDateTime } from '@/lib/format-date'
import { routes } from '@/lib/routes'
import NetworkMark from './network-mark'
import PostThumb from './post-thumb'
import { POST_TONE, postTime, type SocialPost } from './social-types'

type UpcomingCardProps = {
  posts: SocialPost[]
}

/** Home's "Coming up": the next few posts with their time, networks and status. */
export default function UpcomingCard({ posts }: UpcomingCardProps) {
  // Hooks
  const copy = useCopy(socialContent)
  const locale = useLocale()

  // Render logic
  const h = copy.home

  return (
    <DataCard
      title={h.upcomingTitle}
      action={
        <Button
          size="sm"
          variant="outline"
          nativeButton={false}
          render={<Link href={routes.apps.page('social', 'calendar')} />}
        >
          {h.viewCalendar}
        </Button>
      }
    >
      {posts.length === 0 ? (
        <p className="py-6 text-center text-body text-muted-foreground">{h.upcomingEmpty}</p>
      ) : (
        <ul className="flex flex-col divide-y divide-border">
          {posts.map((p) => {
            const at = postTime(p)
            return (
              <li key={p.id} className="flex items-center gap-3 py-3 first:pt-0 last:pb-0">
                <PostThumb url={p.thumbUrl} video={p.thumbIsVideo} />
                <Link
                  href={routes.apps.page('social', 'posts', p.id)}
                  className="flex min-w-0 flex-1 flex-col gap-0.5"
                >
                  <span className="truncate text-body font-medium text-foreground">
                    {p.productTitle ?? copy.uploadedPost}
                  </span>
                  <span className="truncate text-caption text-muted-foreground">
                    {at ? `${formatDateTime(at, locale)} · ` : ''}
                    {copy.sources[p.source]}
                  </span>
                </Link>
                <span className="hidden items-center gap-1 sm:flex">
                  {p.targets.map((t) => (
                    <NetworkMark key={t.id} network={t.network} />
                  ))}
                </span>
                <StatusChip tone={POST_TONE[p.status]}>{copy.statuses[p.status]}</StatusChip>
              </li>
            )
          })}
        </ul>
      )}
    </DataCard>
  )
}
