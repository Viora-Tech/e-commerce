'use client'

import { Input } from '@commerce/ui/shadcn/input'
import { Switch } from '@commerce/ui/shadcn/switch'
import ChoiceSelect from '@/components/apps/shared/choice-select'
import SettingsRow from '@/components/settings/settings-row'
import { socialSetupContent } from '@/data/social-setup'
import { useCopy } from '@/hooks/use-copy'
import type { CaptionStyleForm } from './automation-form'
import { CAPTION_TONES } from './social-types'

type CaptionStyleFieldsProps = {
  idPrefix: string
  value: CaptionStyleForm
  onChange: (style: CaptionStyleForm) => void
}

const EMOJI = ['none', 'few', 'many'] as const
const HASHTAG_COUNTS = [0, 3, 5, 8, 10, 15, 20, 30]

/** Outfy's caption settings, trimmed: written by, tone, emoji, hashtags, price, call to action. */
export default function CaptionStyleFields({ idPrefix, value, onChange }: CaptionStyleFieldsProps) {
  // Hooks
  const { automations: a, settings: s } = useCopy(socialSetupContent)

  // Event handlers
  const handlePatch = (patch: Partial<CaptionStyleForm>) => onChange({ ...value, ...patch })

  // Render logic
  return (
    <>
      <SettingsRow label={a.captionMode} description={a.modeHelp} htmlFor={`${idPrefix}-mode`}>
        <ChoiceSelect
          id={`${idPrefix}-mode`}
          value={value.mode}
          onChange={(v) => handlePatch({ mode: v as CaptionStyleForm['mode'] })}
          options={[
            { value: 'ai', label: a.modes.ai },
            { value: 'template', label: a.modes.template },
          ]}
        />
      </SettingsRow>
      <SettingsRow label={a.tone} htmlFor={`${idPrefix}-tone`}>
        <ChoiceSelect
          id={`${idPrefix}-tone`}
          value={value.tone}
          onChange={(v) => handlePatch({ tone: v as CaptionStyleForm['tone'] })}
          options={[...CAPTION_TONES.map((t) => ({ value: String(t), label: s.tones[t] }))]}
        />
      </SettingsRow>
      <SettingsRow label={a.emoji} htmlFor={`${idPrefix}-emoji`}>
        <ChoiceSelect
          id={`${idPrefix}-emoji`}
          value={value.emoji}
          onChange={(v) => handlePatch({ emoji: v as CaptionStyleForm['emoji'] })}
          options={[...EMOJI.map((e) => ({ value: String(e), label: a.emojis[e] }))]}
        />
      </SettingsRow>
      <SettingsRow label={a.hashtagCount} htmlFor={`${idPrefix}-tags`}>
        <ChoiceSelect
          id={`${idPrefix}-tags`}
          value={String(value.hashtagCount)}
          onChange={(v) => handlePatch({ hashtagCount: Number(v) })}
          options={[...HASHTAG_COUNTS.map((n) => ({ value: String(n), label: String(n) }))]}
        />
      </SettingsRow>
      <SettingsRow label={a.includePrice} htmlFor={`${idPrefix}-price`}>
        <Switch
          id={`${idPrefix}-price`}
          checked={value.includePrice}
          onCheckedChange={(includePrice) => handlePatch({ includePrice })}
        />
      </SettingsRow>
      <SettingsRow label={a.cta} htmlFor={`${idPrefix}-cta`}>
        <Input
          id={`${idPrefix}-cta`}
          maxLength={40}
          placeholder={a.ctaPlaceholder}
          value={value.cta}
          onChange={(e) => handlePatch({ cta: e.target.value })}
        />
      </SettingsRow>
    </>
  )
}
