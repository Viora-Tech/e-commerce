'use client'

import { Input } from '@commerce/ui/shadcn/input'
import { NativeSelect, NativeSelectOption } from '@commerce/ui/shadcn/native-select'
import { Switch } from '@commerce/ui/shadcn/switch'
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
        <NativeSelect
          id={`${idPrefix}-mode`}
          value={value.mode}
          onChange={(e) => handlePatch({ mode: e.target.value as CaptionStyleForm['mode'] })}
        >
          <NativeSelectOption value="ai">{a.modes.ai}</NativeSelectOption>
          <NativeSelectOption value="template">{a.modes.template}</NativeSelectOption>
        </NativeSelect>
      </SettingsRow>
      <SettingsRow label={a.tone} htmlFor={`${idPrefix}-tone`}>
        <NativeSelect
          id={`${idPrefix}-tone`}
          value={value.tone}
          onChange={(e) => handlePatch({ tone: e.target.value as CaptionStyleForm['tone'] })}
        >
          {CAPTION_TONES.map((t) => (
            <NativeSelectOption key={t} value={t}>
              {s.tones[t]}
            </NativeSelectOption>
          ))}
        </NativeSelect>
      </SettingsRow>
      <SettingsRow label={a.emoji} htmlFor={`${idPrefix}-emoji`}>
        <NativeSelect
          id={`${idPrefix}-emoji`}
          value={value.emoji}
          onChange={(e) => handlePatch({ emoji: e.target.value as CaptionStyleForm['emoji'] })}
        >
          {EMOJI.map((e) => (
            <NativeSelectOption key={e} value={e}>
              {a.emojis[e]}
            </NativeSelectOption>
          ))}
        </NativeSelect>
      </SettingsRow>
      <SettingsRow label={a.hashtagCount} htmlFor={`${idPrefix}-tags`}>
        <NativeSelect
          id={`${idPrefix}-tags`}
          value={String(value.hashtagCount)}
          onChange={(e) => handlePatch({ hashtagCount: Number(e.target.value) })}
        >
          {HASHTAG_COUNTS.map((n) => (
            <NativeSelectOption key={n} value={String(n)}>
              {n}
            </NativeSelectOption>
          ))}
        </NativeSelect>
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
