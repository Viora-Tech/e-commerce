'use client'

import { cn } from '@commerce/ui/lib/utils'
import { Button } from '@commerce/ui/shadcn/button'
import { useState } from 'react'
import { toast } from 'sonner'
import DataCard from '@/components/layout/data-card'
import Link from '@/components/layout/link'
import NoticeBar from '@/components/layout/notice-bar'
import PageHeader from '@/components/layout/page-header'
import { socialComposeContent } from '@/data/social-compose'
import { useCopy } from '@/hooks/use-copy'
import { api } from '@/lib/api-client'
import { errorText } from '@/lib/api-errors'
import { useRouter } from '@/lib/navigation'
import { routes } from '@/lib/routes'
import ComposerAccountsCard from './composer-accounts-card'
import ComposerCaptionCard from './composer-caption-card'
import ComposerContentCard from './composer-content-card'
import {
  type ComposerDraft,
  chosenNetworks,
  missing,
  nextBestTime,
  scheduledAt,
} from './composer-state'
import ComposerWhenCard from './composer-when-card'
import SocialPostPreview from './social-post-preview'
import {
  COMPOSER_CARD,
  parseHashtags,
  type SocialAccount,
  type SocialSettingsData,
} from './social-types'

type ComposerFormProps = {
  /** Null: a new post. */
  postId: string | null
  initial: ComposerDraft
  /** False once any copy has gone out: the form is read-only. */
  editable: boolean
  accounts: SocialAccount[]
  settings: SocialSettingsData
}

/**
 * The composer (SocialPilot's layout): what to post, where, the caption with AI and per-network
 * words, and when, in the main column; the live preview per network in a sticky side column.
 */
export default function ComposerForm({
  postId,
  initial,
  editable,
  accounts,
  settings,
}: ComposerFormProps) {
  // Hooks
  const { composer: c } = useCopy(socialComposeContent)
  const router = useRouter()
  const [draft, setDraft] = useState(initial)
  const [saving, setSaving] = useState(false)

  // Event handlers
  const handleChange = (patch: Partial<ComposerDraft>) => setDraft((d) => ({ ...d, ...patch }))
  const handleSave = async () => {
    const gap = missing(draft, editing)
    if (gap) {
      toast.error(c[gap])
      return
    }
    setSaving(true)
    const when = scheduledAt(draft, best)
    try {
      if (postId) {
        await api.social.updatePost({
          id: postId,
          caption: draft.caption,
          hashtags,
          captions: draft.captions,
          scheduledAt: when,
        })
        toast.success(c.saved)
      } else {
        await api.social.createPost({
          productId: draft.source === 'product' ? (draft.product?.id ?? null) : null,
          mediaIds:
            draft.source === 'upload'
              ? draft.media.map((m) => m.id)
              : draft.productMedia.map((m) => m.id),
          pictures: Math.max(1, draft.productMedia.length),
          accountIds: draft.accountIds,
          caption: draft.caption,
          hashtags,
          captions: draft.captions,
          scheduledAt: when,
          approveFirst: draft.approveFirst,
        })
        toast.success(draft.approveFirst ? c.createdApproval : when ? c.created : c.createdNow)
      }
      router.push(back)
    } catch (err) {
      toast.error(errorText(err, c.failed))
    } finally {
      setSaving(false)
    }
  }

  // Render logic
  const editing = postId !== null
  const chosen = chosenNetworks(draft, accounts)
  const best = nextBestTime(settings.networks.find((n) => n.network === (chosen[0] ?? 'instagram')))
  const hashtags = parseHashtags(draft.hashtags)
  const firstUpload = draft.media[0]
  const previewImage =
    draft.source === 'product'
      ? (draft.productMedia[0]?.url ?? draft.product?.imageUrl ?? null)
      : (firstUpload?.url ?? null)
  const previewVideo =
    draft.source === 'upload' && (firstUpload?.contentType?.startsWith('video/') ?? false)
  // The picked account's name, else the store's (never a placeholder word).
  const account = accounts.find((a) => draft.accountIds.includes(a.id))
  const name = account?.username || account?.name || settings.store.name || c.preview
  const back = routes.apps.page('social', 'posts')
  const saveLabel = editing
    ? c.saveChanges
    : draft.approveFirst
      ? c.sendForApproval
      : draft.when === 'now'
        ? c.postNow
        : c.schedule

  return (
    <div className="mx-auto flex w-full max-w-[60rem] flex-col gap-5">
      <PageHeader
        back={{ label: c.back, href: back }}
        title={editing ? c.editTitle : c.newTitle}
        actions={
          <>
            <Button variant="outline" nativeButton={false} render={<Link href={back} />}>
              {c.cancel}
            </Button>
            <Button onClick={handleSave} disabled={saving || !editable}>
              {saveLabel}
            </Button>
          </>
        }
      />
      {editable ? null : <NoticeBar>{c.notEditable}</NoticeBar>}
      <div className="grid gap-5 lg:grid-cols-[minmax(0,1fr)_20rem]">
        <div className="flex flex-col gap-5">
          <ComposerContentCard draft={draft} onChange={handleChange} locked={editing} />
          <ComposerAccountsCard
            draft={draft}
            accounts={accounts}
            networks={settings.networks}
            onChange={handleChange}
            locked={editing}
          />
          <ComposerCaptionCard
            draft={draft}
            chosen={chosen}
            networks={settings.networks}
            defaultHashtags={settings.settings.defaultHashtags}
            onChange={handleChange}
          />
          <ComposerWhenCard
            draft={draft}
            best={best}
            timeZone={settings.timeZone}
            onChange={handleChange}
            editing={editing}
          />
        </div>
        <div className="lg:sticky lg:top-4 lg:self-start">
          <DataCard title={c.preview} className={cn('h-auto', COMPOSER_CARD)}>
            {previewImage || draft.caption ? (
              <SocialPostPreview
                networks={chosen}
                name={name}
                logoUrl={settings.store.logoUrl}
                imageUrl={previewImage}
                video={previewVideo}
                captionFor={(n) => draft.captions[n] || draft.caption}
                hashtags={hashtags}
              />
            ) : (
              <p className="text-body text-muted-foreground">{c.previewEmpty}</p>
            )}
          </DataCard>
        </div>
      </div>
    </div>
  )
}
