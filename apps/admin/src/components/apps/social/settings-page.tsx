'use client'

import { Button } from '@commerce/ui/shadcn/button'
import { Input } from '@commerce/ui/shadcn/input'
import { NativeSelect, NativeSelectOption } from '@commerce/ui/shadcn/native-select'
import { Switch } from '@commerce/ui/shadcn/switch'
import { Textarea } from '@commerce/ui/shadcn/textarea'
import Link from 'next/link'
import { useState } from 'react'
import { toast } from 'sonner'
import LoadFailedState from '@/components/apps/shared/load-failed-state'
import PageHeader from '@/components/layout/page-header'
import SaveBar from '@/components/layout/save-bar'
import SectionPageSkeleton from '@/components/layout/section-page-skeleton'
import SettingsCard from '@/components/settings/settings-card'
import SettingsRow from '@/components/settings/settings-row'
import { socialContent } from '@/data/social'
import { socialSetupContent } from '@/data/social-setup'
import { useCopy } from '@/hooks/use-copy'
import { useLoad } from '@/hooks/use-load'
import { api } from '@/lib/api-client'
import { errorText } from '@/lib/api-errors'
import { routes } from '@/lib/routes'
import { clock } from './calendar-dates'
import NetworkMark from './network-mark'
import {
  CAPTION_TONES,
  type CaptionTone,
  hashtagText,
  parseHashtags,
  type SocialSettingsData,
} from './social-types'

type Form = {
  brandVoice: string
  language: 'en' | 'hi' | 'hinglish'
  hashtags: string
  utm: boolean
  approveFirst: boolean
  tone: CaptionTone
  bestTime: boolean
}

const formOf = (s: SocialSettingsData['settings']): Form => ({
  brandVoice: s.brandVoice,
  language: s.language,
  hashtags: hashtagText(s.defaultHashtags),
  utm: s.utm,
  approveFirst: s.approveFirst,
  tone: s.tone,
  bestTime: s.bestTime,
})

const slotsText = (slots: { from: number; to: number }[]) =>
  slots.map((s) => `${clock(s.from)}-${clock(s.to)}`).join(', ')

/** Settings: caption tone, language, brand voice and default hashtags; approvals and links; time zone and best times. */
export default function SocialSettingsPage() {
  // Hooks
  const copy = useCopy(socialContent)
  const setup = useCopy(socialSetupContent)
  const { data, failed, retry } = useLoad(() => api.social.settings(), [])
  const [form, setForm] = useState<Form | null>(null)
  const [busy, setBusy] = useState(false)

  // Event handlers
  const handleChange = (patch: Partial<Form>) =>
    setForm((f) => ({ ...(f ?? (saved as Form)), ...patch }))
  const handleSave = async () => {
    if (!form) return
    setBusy(true)
    try {
      await api.social.saveSettings({
        brandVoice: form.brandVoice,
        language: form.language,
        defaultHashtags: parseHashtags(form.hashtags),
        utm: form.utm,
        approveFirst: form.approveFirst,
        tone: form.tone,
        bestTime: form.bestTime,
      })
      toast.success(setup.saved)
      setForm(null)
      retry()
    } catch (err) {
      toast.error(errorText(err, setup.failed))
    } finally {
      setBusy(false)
    }
  }

  // Early returns
  const s = setup.settings
  const saved = data ? formOf(data.settings) : null
  const current = form ?? saved
  const dirty = form !== null && JSON.stringify(form) !== JSON.stringify(saved)
  if (failed) {
    return <LoadFailedState size="page" heading={s.loadFailed} failed={failed} onRetry={retry} />
  }
  if (!data || !current) return <SectionPageSkeleton cards={3} />

  // Render logic

  return (
    <div className="mx-auto flex w-full max-w-[50rem] flex-col gap-5">
      <SaveBar
        open={dirty}
        message={setup.unsaved}
        saveLabel={setup.save}
        discardLabel={setup.discard}
        onSave={handleSave}
        onDiscard={() => setForm(null)}
        saving={busy}
      />
      <PageHeader title={s.title} summary={s.subtitle} />
      <SettingsCard title={s.captions} description={s.captionsHelp}>
        <SettingsRow label={s.tone} htmlFor="social-tone">
          <NativeSelect
            id="social-tone"
            value={current.tone}
            onChange={(e) => handleChange({ tone: e.target.value as CaptionTone })}
          >
            {CAPTION_TONES.map((t) => (
              <NativeSelectOption key={t} value={t}>
                {s.tones[t]}
              </NativeSelectOption>
            ))}
          </NativeSelect>
        </SettingsRow>
        <SettingsRow label={s.language} htmlFor="social-language">
          <NativeSelect
            id="social-language"
            value={current.language}
            onChange={(e) => handleChange({ language: e.target.value as Form['language'] })}
          >
            {(['en', 'hi', 'hinglish'] as const).map((l) => (
              <NativeSelectOption key={l} value={l}>
                {s.languages[l]}
              </NativeSelectOption>
            ))}
          </NativeSelect>
        </SettingsRow>
        <SettingsRow label={s.brandVoice} description={s.brandVoiceHelp} htmlFor="social-voice">
          <Textarea
            id="social-voice"
            rows={3}
            maxLength={500}
            placeholder={s.brandVoicePlaceholder}
            value={current.brandVoice}
            onChange={(e) => handleChange({ brandVoice: e.target.value })}
          />
        </SettingsRow>
        <SettingsRow label={s.hashtags} description={s.hashtagsHelp} htmlFor="social-tags">
          <Input
            id="social-tags"
            placeholder="#gaming #mousepad"
            value={current.hashtags}
            onChange={(e) => handleChange({ hashtags: e.target.value })}
          />
        </SettingsRow>
      </SettingsCard>
      <SettingsCard title={s.posting}>
        <SettingsRow
          label={s.approveFirst}
          description={s.approveFirstHelp}
          htmlFor="social-approve-all"
        >
          <Switch
            id="social-approve-all"
            checked={current.approveFirst}
            onCheckedChange={(approveFirst) => handleChange({ approveFirst })}
          />
        </SettingsRow>
        <SettingsRow label={s.utm} description={s.utmHelp} htmlFor="social-utm">
          <Switch
            id="social-utm"
            checked={current.utm}
            onCheckedChange={(utm) => handleChange({ utm })}
          />
        </SettingsRow>
      </SettingsCard>
      <SettingsCard title={s.timing} description={s.timingHelp}>
        <SettingsRow label={s.timeZone}>
          <div className="flex flex-wrap items-center gap-3">
            <span className="text-body text-foreground">{data.timeZone}</span>
            <Button
              size="sm"
              variant="outline"
              nativeButton={false}
              render={<Link href={routes.settings.store()} />}
            >
              {s.changeZone}
            </Button>
          </div>
        </SettingsRow>
        <SettingsRow label={s.bestTime} description={s.bestTimeHelp} htmlFor="social-best">
          <Switch
            id="social-best"
            checked={current.bestTime}
            onCheckedChange={(bestTime) => handleChange({ bestTime })}
          />
        </SettingsRow>
        <ul className="flex flex-col divide-y divide-border rounded-md border border-border">
          {data.networks.map((n) => (
            <li key={n.network} className="flex flex-wrap items-center gap-3 px-3 py-2.5 text-body">
              <NetworkMark network={n.network} />
              <span className="w-24 font-medium text-foreground">{copy.networks[n.network]}</span>
              {n.publishes ? (
                <span className="flex flex-1 flex-col text-caption text-muted-foreground">
                  <span>
                    {s.weekdays}: {slotsText(n.bestTimes.weekday)}
                  </span>
                  <span>
                    {s.weekends}: {slotsText(n.bestTimes.weekend)}
                  </span>
                </span>
              ) : (
                <span className="text-caption text-muted-foreground">{s.later}</span>
              )}
            </li>
          ))}
        </ul>
      </SettingsCard>
    </div>
  )
}
