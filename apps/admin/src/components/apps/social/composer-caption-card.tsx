'use client'

import { AiIcon } from '@commerce/ui/icons'
import { cn } from '@commerce/ui/lib/utils'
import { Button } from '@commerce/ui/shadcn/button'
import { Input } from '@commerce/ui/shadcn/input'
import { NativeSelect, NativeSelectOption } from '@commerce/ui/shadcn/native-select'
import { Switch } from '@commerce/ui/shadcn/switch'
import { Textarea } from '@commerce/ui/shadcn/textarea'
import { useState } from 'react'
import { toast } from 'sonner'
import SettingsCard from '@/components/settings/settings-card'
import SettingsRow from '@/components/settings/settings-row'
import { socialContent } from '@/data/social'
import { socialComposeContent } from '@/data/social-compose'
import { useCopy } from '@/hooks/use-copy'
import { api } from '@/lib/api-client'
import { errorText } from '@/lib/api-errors'
import type { ComposerDraft, NetworkInfo } from './composer-state'
import NetworkMark from './network-mark'
import { CAPTION_TONES, type CaptionTone, hashtagText, type SocialNetwork } from './social-types'

type ComposerCaptionCardProps = {
  draft: ComposerDraft
  /** Networks of the ticked accounts, in display order. */
  chosen: SocialNetwork[]
  networks: NetworkInfo[]
  onChange: (patch: Partial<ComposerDraft>) => void
}

/** The character count's colour: red once over the network's limit. */
const countClass = (used: number, limit: number) =>
  cn('text-caption tabular-nums', used > limit ? 'text-danger' : 'text-muted-foreground')

/**
 * "Caption": the main words with Write with AI (tone, from the product), hashtags, and an
 * optional different caption per network with each network's length limit.
 */
export default function ComposerCaptionCard({
  draft,
  chosen,
  networks,
  onChange,
}: ComposerCaptionCardProps) {
  // Hooks
  const copy = useCopy(socialContent)
  const { composer: c } = useCopy(socialComposeContent)
  const [writing, setWriting] = useState(false)
  const [perNetwork, setPerNetwork] = useState(Object.keys(draft.captions).length > 0)

  // Event handlers
  const handleWrite = async () => {
    if (!draft.product) {
      toast.info(c.aiNeedsProduct)
      return
    }
    setWriting(true)
    try {
      const targets = chosen.length ? chosen : (['instagram'] as SocialNetwork[])
      const r = await api.social.captionPreview({
        productId: draft.product.id,
        networks: targets,
        style: { mode: 'ai', tone: draft.tone },
      })
      const [first, ...rest] = targets
      const main = (first && r.captions[first]) ?? ''
      const captions: ComposerDraft['captions'] = {}
      for (const n of rest) {
        const text = r.captions[n]
        if (text && text !== main) captions[n] = text
      }
      onChange({ caption: main, captions, hashtags: hashtagText(r.hashtags) })
      if (Object.keys(captions).length) setPerNetwork(true)
      const guarded = Object.keys(r.guarded ?? {}) as SocialNetwork[]
      if (r.templateReason) toast.info(c.aiTemplate)
      else if (guarded.length)
        toast.info(c.aiGuarded(guarded.map((n) => copy.networks[n]).join(', ')))
      else toast.success(c.aiDone)
    } catch (err) {
      toast.error(errorText(err, c.failed))
    } finally {
      setWriting(false)
    }
  }
  const handleOverride = (n: SocialNetwork, text: string) => {
    const captions = { ...draft.captions }
    if (text.trim()) captions[n] = text
    else delete captions[n]
    onChange({ captions })
  }

  // Render logic
  const limitOf = (n: SocialNetwork) => networks.find((i) => i.network === n)?.caption.chars ?? 2200
  const mainLimit = Math.min(...(chosen.length ? chosen : ['instagram' as const]).map(limitOf))

  return (
    <SettingsCard title={c.caption}>
      <div className="flex flex-wrap items-center gap-2">
        <Button variant="outline" onClick={handleWrite} disabled={writing}>
          <AiIcon />
          {writing ? c.writing : c.writeWithAi}
        </Button>
        <NativeSelect
          size="sm"
          aria-label={c.tone}
          value={draft.tone}
          onChange={(e) => onChange({ tone: e.target.value as CaptionTone })}
        >
          {CAPTION_TONES.map((t) => (
            <NativeSelectOption key={t} value={t}>
              {c.tones[t]}
            </NativeSelectOption>
          ))}
        </NativeSelect>
      </div>
      <div className="flex flex-col gap-1">
        <Textarea
          rows={6}
          aria-label={c.caption}
          placeholder={c.captionPlaceholder}
          value={draft.caption}
          onChange={(e) => onChange({ caption: e.target.value })}
        />
        <div className="flex justify-end">
          <span className={countClass(draft.caption.length, mainLimit)}>
            {c.chars(draft.caption.length, mainLimit)}
          </span>
        </div>
      </div>
      <SettingsRow label={c.hashtags} description={c.hashtagsHelp} htmlFor="social-hashtags">
        <Input
          id="social-hashtags"
          value={draft.hashtags}
          placeholder="#gaming #mousepad"
          onChange={(e) => onChange({ hashtags: e.target.value })}
        />
      </SettingsRow>
      {chosen.length > 1 ? (
        <SettingsRow label={c.perNetwork} description={c.perNetworkHelp} htmlFor="social-per-net">
          <Switch
            id="social-per-net"
            checked={perNetwork}
            onCheckedChange={(on) => {
              setPerNetwork(on)
              if (!on) onChange({ captions: {} })
            }}
          />
        </SettingsRow>
      ) : null}
      {perNetwork && chosen.length > 1
        ? chosen.map((n) => {
            const text = draft.captions[n] ?? ''
            const limit = limitOf(n)
            return (
              <div key={n} className="flex flex-col gap-1">
                <span className="flex items-center gap-2 text-body font-medium text-foreground">
                  <NetworkMark network={n} />
                  {copy.networks[n]}
                </span>
                <Textarea
                  rows={3}
                  aria-label={copy.networks[n]}
                  placeholder={c.sameAsMain}
                  value={text}
                  onChange={(e) => handleOverride(n, e.target.value)}
                />
                <div className="flex justify-end">
                  <span className={countClass((text || draft.caption).length, limit)}>
                    {c.chars((text || draft.caption).length, limit)}
                  </span>
                </div>
              </div>
            )
          })
        : null}
    </SettingsCard>
  )
}
