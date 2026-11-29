'use client'

import { ImageIcon, Video } from '@commerce/ui/icons'
import { useState } from 'react'
import FallbackImage from '@/components/layout/fallback-image'
import PillTabs from '@/components/layout/pill-tabs'
import { socialContent } from '@/data/social'
import { socialComposeContent } from '@/data/social-compose'
import { useCopy } from '@/hooks/use-copy'
import NetworkMark from './network-mark'
import type { SocialNetwork } from './social-types'

type SocialPostPreviewProps = {
  /** Networks to preview, one tab each; the first opens. */
  networks: SocialNetwork[]
  /** The account name above the picture. */
  name: string
  /** The store's logo in the round avatar; the name's initials when there is none. */
  logoUrl?: string | null
  imageUrl: string | null
  video?: boolean
  /** Caption per network (overrides already applied). */
  captionFor: (network: SocialNetwork) => string
  hashtags: string[]
}

/**
 * The live preview (SS's "Instagram preview"): the account row, the picture, then the caption as
 * the network shows it, with "link in bio" on Instagram and the hashtags after.
 */
export default function SocialPostPreview({
  networks,
  name,
  logoUrl = null,
  imageUrl,
  video = false,
  captionFor,
  hashtags,
}: SocialPostPreviewProps) {
  // Hooks
  const copy = useCopy(socialContent)
  const { composer: c } = useCopy(socialComposeContent)
  const [picked, setPicked] = useState<SocialNetwork | null>(null)

  // Render logic
  const shown = networks.length ? networks : (['instagram'] as SocialNetwork[])
  const network = picked && shown.includes(picked) ? picked : (shown[0] ?? 'instagram')
  const caption = captionFor(network)
  const initials = name.slice(0, 2).toUpperCase()

  return (
    <div className="flex flex-col gap-3">
      {shown.length > 1 ? (
        <PillTabs
          variant="segmented"
          label={c.preview}
          tabs={shown.map((n) => ({ value: n, label: copy.networks[n] }))}
          value={network}
          onChange={setPicked}
        />
      ) : null}
      <div className="overflow-hidden rounded-lg border border-border bg-card">
        <div className="flex items-center gap-2 px-3 py-2.5">
          <span className="flex size-7 shrink-0 items-center justify-center overflow-hidden rounded-full border border-border bg-muted text-caption font-medium text-foreground">
            <FallbackImage
              src={logoUrl}
              className="size-full bg-card object-contain"
              fallback={initials}
            />
          </span>
          <span className="flex-1 truncate text-body font-medium text-foreground">{name}</span>
          <NetworkMark network={network} />
        </div>
        <div className="flex aspect-[4/5] items-center justify-center bg-muted text-muted-foreground">
          {imageUrl && !video ? (
            <FallbackImage
              src={imageUrl}
              className="size-full object-cover"
              fallback={<ImageIcon className="size-8" aria-hidden />}
            />
          ) : video ? (
            <Video className="size-8" />
          ) : (
            <ImageIcon className="size-8" />
          )}
        </div>
        <div className="flex flex-col gap-1.5 px-3 py-3 text-body text-foreground">
          <p className="whitespace-pre-line break-words">
            <span className="font-medium">{name} </span>
            {caption || <span className="text-muted-foreground">{copy.noCaption}</span>}
          </p>
          {network === 'instagram' ? <p className="text-muted-foreground">{c.linkInBio}</p> : null}
          {hashtags.length ? <p className="break-words text-link">{hashtags.join(' ')}</p> : null}
        </div>
      </div>
    </div>
  )
}
