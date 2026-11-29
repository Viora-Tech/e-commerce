'use client'

import { CheckIcon, ExternalLink, Pencil, RotateCcw, X } from '@commerce/ui/icons'
import { useState } from 'react'
import { toast } from 'sonner'
import type { ActionItem } from '@/components/layout/action-menu'
import ConfirmDialog from '@/components/layout/confirm-dialog'
import StatusChip from '@/components/layout/status-chip'
import RowMenu from '@/components/table/row-menu'
import { socialContent } from '@/data/social'
import { useCopy, useLocale } from '@/hooks/use-copy'
import { api } from '@/lib/api-client'
import { errorText } from '@/lib/api-errors'
import { formatDateTime } from '@/lib/format-date'
import { routes } from '@/lib/routes'
import NetworkMark from './network-mark'
import PostThumb from './post-thumb'
import PostToXButton from './post-to-x-button'
import { POST_TONE, postTime, type SocialPost, TARGET_TONE } from './social-types'

type QueuePostRowProps = {
  post: SocialPost
  /** A change was saved: the list reads again. */
  onChanged: () => void
}

const EDITABLE = new Set(['draft', 'needs_approval', 'scheduled'])

/**
 * One post in the queue: picture, words, time, its status chip and each account's result; every
 * action (approve, edit, try again, view, cancel) sits in one ⋯ menu at the row's end.
 */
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
  const handleRetry = () =>
    run(
      () => Promise.all(failedTargets.map((t) => api.social.retryTarget({ id: t.id }))),
      q.retried,
    )
  const handleCancel = () => run(() => api.social.cancelPost({ id: post.id }), q.cancelled)

  // Render logic
  const q = copy.queue
  const at = postTime(post)
  const started = post.targets.some((t) => t.status === 'publishing' || t.status === 'published')
  const editable = EDITABLE.has(post.status) && !started
  const cancellable = post.targets.some((t) => t.status === 'scheduled')
  const published = post.targets.find((t) => t.publishedAt)?.publishedAt
  const failedTargets = post.targets.filter((t) => t.status === 'failed')
  const items: ActionItem[] = [
    {
      label: q.approve,
      tip: q.tips.approve,
      icon: CheckIcon,
      hidden: post.status !== 'needs_approval',
      onSelect: handleApprove,
    },
    {
      label: q.edit,
      tip: q.tips.edit,
      icon: Pencil,
      hidden: !editable,
      href: routes.apps.page('social', 'posts', post.id),
    },
    {
      label: q.retry,
      tip: q.tips.retry,
      icon: RotateCcw,
      hidden: failedTargets.length === 0,
      onSelect: handleRetry,
    },
    ...post.targets.flatMap((t) =>
      t.permalink
        ? [
            {
              id: `view-${t.id}`,
              label: q.viewOn(copy.networks[t.network ?? 'instagram']),
              tip: q.tips.view,
              icon: ExternalLink,
              href: t.permalink,
              newTab: true,
            },
          ]
        : [],
    ),
    {
      label: q.cancel,
      tip: q.tips.cancel,
      icon: X,
      destructive: true,
      hidden: !cancellable,
      onSelect: () => setCancelling(true),
    },
  ]
  const timeLine =
    post.status === 'needs_approval'
      ? q.waitingApproval
      : published
        ? q.went(formatDateTime(published, locale))
        : at
          ? q.goesOut(formatDateTime(at, locale))
          : ''

  return (
    <li className="flex gap-3 px-5 py-4">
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
              {t.status === 'ready_manual' && t.xIntentUrl ? (
                <PostToXButton targetId={t.id} intentUrl={t.xIntentUrl} onPosted={onChanged} />
              ) : null}
            </li>
          ))}
        </ul>
      </div>
      <div className="shrink-0">
        <RowMenu compact items={busy ? items.map((i) => ({ ...i, disabled: true })) : items} />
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
