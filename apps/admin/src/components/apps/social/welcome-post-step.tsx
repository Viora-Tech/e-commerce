'use client'

import { CheckIcon } from '@commerce/ui/icons'
import { Button } from '@commerce/ui/shadcn/button'
import { Spinner } from '@commerce/ui/shadcn/spinner'
import { useState } from 'react'
import { toast } from 'sonner'
import Link from '@/components/layout/link'
import { socialContent } from '@/data/social'
import { socialComposeContent } from '@/data/social-compose'
import { useCopy, useLocale } from '@/hooks/use-copy'
import { useLoad } from '@/hooks/use-load'
import { api } from '@/lib/api-client'
import { errorText } from '@/lib/api-errors'
import { formatDateTime } from '@/lib/format-date'
import { routes } from '@/lib/routes'
import { nextBestTime } from './composer-state'
import SocialPostPreview from './social-post-preview'
import {
  type CaptionTone,
  PUBLISHING_NETWORKS,
  type SocialAccount,
  type SocialSettingsData,
} from './social-types'

type WelcomePostStepProps = {
  accounts: SocialAccount[]
  settings: SocialSettingsData
  onNext: () => void
}

/** The newest live product after `skip` others, with its AI (or template) Instagram caption. */
async function draftFirstPost(skip: number, tone: CaptionTone) {
  const list = await api.products.list({ page: skip + 1, perPage: 1, status: 'active' })
  const product = list.items[0]
  if (!product) return { product: null, total: list.total, preview: null }
  const preview = await api.social.captionPreview({
    productId: product.id,
    networks: ['instagram'],
    style: { mode: 'ai', tone },
  })
  return { product, total: list.total, preview }
}

/**
 * Step 2, "Your first post is ready": a real product, its picture and an AI caption in an
 * Instagram preview, with "try another" and tone chips; nothing goes out until confirmed.
 */
export default function WelcomePostStep({ accounts, settings, onNext }: WelcomePostStepProps) {
  // Hooks
  const copy = useCopy(socialContent)
  const { welcome } = useCopy(socialComposeContent)
  const locale = useLocale()
  const [skip, setSkip] = useState(0)
  const [tone, setTone] = useState<CaptionTone>(settings.settings.tone)
  const [busy, setBusy] = useState(false)
  const [scheduled, setScheduled] = useState<Date | null>(null)
  const { data, failed, retry } = useLoad(() => draftFirstPost(skip, tone), [skip, tone])

  // Event handlers
  const handleSchedule = async () => {
    if (!data?.product || !data.preview) return
    setBusy(true)
    try {
      await api.social.createPost({
        productId: data.product.id,
        accountIds: ready.map((a) => a.id),
        caption: data.preview.captions.instagram ?? '',
        hashtags: data.preview.hashtags,
        scheduledAt: best,
      })
      setScheduled(best)
      onNext()
    } catch (err) {
      toast.error(errorText(err, welcome.post.needAccount))
    } finally {
      setBusy(false)
    }
  }
  const handleAnother = () => setSkip((n) => (data && n + 1 < data.total ? n + 1 : 0))

  // Early returns
  const w = welcome.post
  const ready = accounts.filter(
    (a) => a.status === 'connected' && PUBLISHING_NETWORKS.includes(a.network),
  )
  const best = nextBestTime(settings.networks.find((n) => n.network === 'instagram'))
  if (failed) {
    return (
      <div className="flex flex-col items-center gap-3 text-center">
        <p className="text-body text-muted-foreground">{w.making}</p>
        <Button variant="outline" onClick={retry}>
          {w.another}
        </Button>
      </div>
    )
  }
  if (!data) {
    return (
      <div className="flex flex-col items-center gap-3 py-10 text-center">
        <Spinner />
        <p className="text-body text-muted-foreground">{w.making}</p>
      </div>
    )
  }
  if (!data.product || !data.preview) {
    return (
      <div className="flex flex-col items-center gap-3 text-center">
        <p className="text-body text-muted-foreground">{w.noProduct}</p>
        <Button nativeButton={false} render={<Link href={routes.products.new()} />}>
          {w.addProduct}
        </Button>
      </div>
    )
  }

  // Render logic

  return (
    <div className="flex flex-col items-center gap-5">
      <div className="flex flex-col gap-2 text-center">
        <span className="text-caption text-muted-foreground">{w.eyebrow}</span>
        <h1 className="text-page-title text-ink-strong">{w.title}</h1>
        <p className="text-body text-muted-foreground">{w.body}</p>
        <p className="text-caption text-muted-foreground">
          {w.writtenFor(copy.networks.instagram)}
        </p>
      </div>
      <div className="w-full max-w-[22rem]">
        <SocialPostPreview
          networks={['instagram']}
          name={ready[0]?.username ?? ready[0]?.name ?? data.product.title}
          imageUrl={data.product.imageUrl}
          captionFor={(n) => data.preview?.captions[n] ?? ''}
          hashtags={data.preview.hashtags}
        />
      </div>
      <ul className="flex flex-wrap justify-center gap-x-4 gap-y-1 text-caption text-success">
        {w.checks.map((t) => (
          <li key={t} className="flex items-center gap-1">
            <CheckIcon className="size-3.5" />
            {t}
          </li>
        ))}
      </ul>
      <div className="flex flex-wrap justify-center gap-2">
        <Button size="sm" variant="outline" onClick={handleAnother}>
          {w.another}
        </Button>
        <Button size="sm" variant="outline" onClick={() => setTone('playful')}>
          {w.playful}
        </Button>
        <Button size="sm" variant="outline" onClick={() => setTone('premium')}>
          {w.premium}
        </Button>
      </div>
      {ready.length ? (
        <Button onClick={handleSchedule} disabled={busy}>
          {w.approve}
        </Button>
      ) : (
        <Button onClick={onNext}>{w.continue}</Button>
      )}
      <p className="text-caption text-muted-foreground">
        {scheduled
          ? w.scheduled(formatDateTime(scheduled, locale))
          : ready.length
            ? `${w.nothingYet} ${w.scheduled(formatDateTime(best, locale))}`
            : w.needAccount}
      </p>
    </div>
  )
}
