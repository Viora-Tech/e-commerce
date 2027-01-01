'use client'

import type { AppPageProps } from '@/apps/registry'
import LoadFailedState from '@/components/apps/shared/load-failed-state'
import DataCardSkeleton from '@/components/layout/data-card-skeleton'
import PageHeaderSkeleton from '@/components/layout/page-header-skeleton'
import { socialComposeContent } from '@/data/social-compose'
import { useCopy } from '@/hooks/use-copy'
import { useLoad } from '@/hooks/use-load'
import { api } from '@/lib/api-client'
import { useSearchParams } from '@/lib/navigation'
import ComposerForm from './composer-form'
import { type ComposerDraft, emptyDraft, toLocalInput } from './composer-state'
import type { SocialNetwork } from './social-types'

/** Accounts, settings and, when editing, the post with its product; then the starting draft. */
async function loadComposer(id: string | null, at: Date | null) {
  const [accounts, settings] = await Promise.all([api.social.accounts(), api.social.settings()])
  const base = emptyDraft({
    at,
    approveFirst: settings.settings.approveFirst,
    tone: settings.settings.tone,
    bestTime: settings.settings.bestTime,
  })
  if (!id) return { accounts, settings, draft: base, editable: true }
  const { post, targets } = await api.social.post({ id })
  const product = post.productId
    ? (await api.products.list({ page: 1, perPage: 1, ids: [post.productId] })).items[0]
    : undefined
  const networkOf = new Map(accounts.map((a) => [a.id, a.network]))
  const captions: Partial<Record<SocialNetwork, string>> = {}
  for (const t of targets) {
    const n = t.accountId ? networkOf.get(t.accountId) : undefined
    if (n && t.captionOverride) captions[n] = t.captionOverride
  }
  const started = targets.some((t) => t.status === 'publishing' || t.status === 'published')
  const draft: ComposerDraft = {
    ...base,
    source: product || !post.media.length ? 'product' : 'upload',
    product: product ? { id: product.id, title: product.title, imageUrl: product.imageUrl } : null,
    accountIds: targets.flatMap((t) => (t.accountId ? [t.accountId] : [])),
    caption: post.caption,
    hashtags: post.hashtags.join(' '),
    captions,
    when: 'later',
    at: toLocalInput(post.scheduledAt ? new Date(post.scheduledAt) : new Date()),
  }
  return {
    accounts,
    settings,
    draft,
    editable: ['draft', 'needs_approval', 'scheduled'].includes(post.status) && !started,
  }
}

/** The calendar's `?at=` day, or null. */
function atFrom(value: string | null): Date | null {
  const at = value ? new Date(value) : null
  return at && !Number.isNaN(at.getTime()) ? at : null
}

/** Create post (`posts/new`, `?at=` from a calendar day) and Edit post (`posts/[id]`). */
export default function SocialComposerPage({ params }: AppPageProps) {
  // Hooks
  const { composer: c } = useCopy(socialComposeContent)
  const search = useSearchParams()
  const { data, failed, retry } = useLoad(
    () => loadComposer(params.id ?? null, atFrom(search.get('at'))),
    [params.id, search.get('at')],
  )

  // Early returns
  if (failed) {
    return <LoadFailedState size="page" heading={c.loadFailed} failed={failed} onRetry={retry} />
  }
  if (!data) {
    return (
      <div className="flex flex-col gap-5">
        <PageHeaderSkeleton />
        <DataCardSkeleton fields={3} />
        <DataCardSkeleton fields={2} />
      </div>
    )
  }

  // Render logic
  return (
    <ComposerForm
      key={params.id ?? 'new'}
      postId={params.id ?? null}
      initial={data.draft}
      editable={data.editable}
      accounts={data.accounts}
      settings={data.settings}
    />
  )
}
