'use client'

import { ExternalLink, RotateCcw } from '@commerce/ui/icons'
import { Button } from '@commerce/ui/shadcn/button'
import Link from 'next/link'
import { useState } from 'react'
import { toast } from 'sonner'
import ConfirmDialog from '@/components/layout/confirm-dialog'
import StatusChip from '@/components/layout/status-chip'
import { socialContent } from '@/data/social'
import { useCopy, useLocale } from '@/hooks/use-copy'
import { api } from '@/lib/api-client'
import { errorText } from '@/lib/api-errors'
import { formatDateTime } from '@/lib/format-date'
import { routes } from '@/lib/routes'
import NetworkMark from './network-mark'
import PostThumb from './post-thumb'
import { POST_TONE, postTime, type SocialPost, TARGET_TONE } from './social-types'

type QueuePostRowProps = {
  post: SocialPost
  /** A change was saved: the list reads again. */
  onChanged: () => void
}

const EDITABLE = new Set(['draft', 'needs_approval', 'scheduled'])

/** One post in the queue: picture, words, time, each account's result and the post's actions. */
export default function QueuePostRow({ post, onChanged }: QueuePostRowProps) {
  // Hooks
  const copy = useCopy(socialContent)
  const locale = useLocale()
  const [busy, setBusy] = useState(false)
  const [cancelling, setCancelling] = useState(false)

  // Event handlers
  const run = async (call: () => Promise<unknown>, done: string) => {
    setBusy(true)
    try {
      await call()
      toast.success(done)
      onChanged()
    } catch (err) {
      toast.error(errorText(err, copy.failedLoad))
    } finally {
      setBusy(false)
    }
  }
  const handleApprove = () => run(() => api.social.approvePost({ id: post.id }), q.approved)
  const handleRetry = (id: string) => run(() => api.social.retryTarget({ id }), q.retried)
  const handleCancel = () => run(() => api.social.cancelPost({ id: post.id }), q.cancelled)

  // Render logic
  const q = copy.queue
  const at = postTime(post)
  const started = post.targets.some((t) => t.status === 'publishing' || t.status === 'published')
  const editable = EDITABLE.has(post.status) && !started
  const cancellable = post.targets.some((t) => t.status === 'scheduled')
  const published = post.targets.find((t) => t.publishedAt)?.publishedAt
  const timeLine =
    post.status === 'needs_approval'
      ? q.waitingApproval
      : published
        ? q.went(formatDateTime(published, locale))
        : at
          ? q.goesOut(formatDateTime(at, locale))
          : ''

  return (
    <li className="flex flex-col gap-3 px-5 py-4 sm:flex-row sm:items-start">
      <PostThumb url={post.thumbUrl} video={post.thumbIsVideo} className="size-16" />
      <div className="flex min-w-0 flex-1 flex-col gap-1.5">
        <div className="flex flex-wrap items-center gap-2">
          <span className="text-body font-medium text-foreground">
            {post.productTitle ?? copy.uploadedPost}
          </span>
          <StatusChip tone={POST_TONE[post.status]}>{copy.statuses[post.status]}</StatusChip>
          <span className="text-caption text-muted-foreground">{copy.sources[post.source]}</span>
        </div>
        <p className="line-clamp-2 text-body text-muted-foreground">
          {post.caption || copy.noCaption}
        </p>
        <p className="text-caption text-muted-foreground">{timeLine}</p>
        <ul className="flex flex-col gap-1.5 pt-1">
          {post.targets.map((t) => (
            <li key={t.id} className="flex flex-wrap items-center gap-2 text-caption">
              <NetworkMark network={t.network} />
              <span className="text-foreground">
                {t.username ? `@${t.username}` : (t.accountName ?? q.disconnected)}
              </span>
              <StatusChip tone={TARGET_TONE[t.status]} variant="dot">
                {copy.targetStatuses[t.status]}
              </StatusChip>
              {t.errorMessage && t.status !== 'published' ? (
                <span className="text-muted-foreground">{t.errorMessage}</span>
              ) : null}
              {t.permalink ? (
                <a
                  href={t.permalink}
                  target="_blank"
                  rel="noreferrer"
                  className="inline-flex items-center gap-1 text-link hover:underline"
                >
                  {q.view}
                  <ExternalLink className="size-3.5" />
                </a>
              ) : null}
              {t.status === 'failed' ? (
                <Button
                  size="xs"
                  variant="outline"
                  disabled={busy}
                  onClick={() => handleRetry(t.id)}
                >
                  <RotateCcw />
                  {q.retry}
                </Button>
              ) : null}
            </li>
          ))}
        </ul>
      </div>
      <div className="flex shrink-0 flex-wrap gap-2">
        {post.status === 'needs_approval' ? (
          <Button size="sm" disabled={busy} onClick={handleApprove}>
            {q.approve}
          </Button>
        ) : null}
        {editable ? (
          <Button
            size="sm"
            variant="outline"
            nativeButton={false}
            render={<Link href={routes.apps.page('social', 'posts', post.id)} />}
          >
            {q.edit}
          </Button>
        ) : null}
        {cancellable ? (
          <Button size="sm" variant="ghost" disabled={busy} onClick={() => setCancelling(true)}>
            {q.cancel}
          </Button>
        ) : null}
      </div>
      <ConfirmDialog
        open={cancelling}
        onOpenChange={setCancelling}
        title={q.cancelTitle}
        body={q.cancelBody}
        confirmLabel={q.cancel}
        cancelLabel={q.keep}
        tone="destructive"
        onConfirm={handleCancel}
      />
    </li>
  )
}
