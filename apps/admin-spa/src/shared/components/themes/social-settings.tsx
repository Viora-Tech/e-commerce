'use client'

import { SOCIAL_PLATFORMS, type SocialPlatform, type Theme } from '@commerce/core/theme'
import { cn } from '@commerce/ui/lib/utils'
import { Input } from '@commerce/ui/shadcn/input'
import { useState } from 'react'
import { customizeThemeSettingsContent } from '@/data/customize-theme-settings'
import { useCopy } from '@/hooks/use-copy'
import { FIELD_CONTROL } from '@/lib/customize-field-styles'
import { PLATFORM_LOGOS } from '@/lib/platform-logos'
import { socialText, socialUrl } from '@/lib/social-link'

type SocialSettingsProps = {
  theme: Theme
  onChange: (next: Theme) => void
}

/** The boxes, top to bottom (saved links keep `SOCIAL_PLATFORMS`' order, as the store draws). */
const ORDER: SocialPlatform[] = [
  'instagram',
  'youtube',
  'whatsapp',
  'twitter',
  'facebook',
  'discord',
]

/**
 * Theme settings › Social media (Figma "Editor sidebars · Shopify copy", frame 65): one box per
 * network with its logo inside, grey while empty. A full link or an "@name" both work; what is
 * saved is always the full link. A blank or half-typed box drops the network.
 */
export default function SocialSettings({ theme, onChange }: SocialSettingsProps) {
  // Hooks
  const copy = useCopy(customizeThemeSettingsContent.social)
  /** What is being typed, until the box is left. */
  const [drafts, setDrafts] = useState<Partial<Record<SocialPlatform, string>>>({})

  // Helpers
  const savedUrl = (platform: SocialPlatform) =>
    theme.social.links.find((l) => l.platform === platform)?.url

  // Event handlers
  const handleChange = (platform: SocialPlatform, value: string) => {
    setDrafts((d) => ({ ...d, [platform]: value }))
    const url = value.trim() ? socialUrl(platform, value) : null
    if ((url ?? undefined) === savedUrl(platform)) return
    const rest = theme.social.links.filter((l) => l.platform !== platform)
    const links = url ? [...rest, { platform, url }] : rest
    links.sort(
      (a, b) => SOCIAL_PLATFORMS.indexOf(a.platform) - SOCIAL_PLATFORMS.indexOf(b.platform),
    )
    onChange({ ...theme, social: { links } })
  }

  /** A box left with a good value shows the saved link again; a wrong one keeps its words. */
  const handleBlur = (platform: SocialPlatform) =>
    setDrafts(({ [platform]: draft, ...rest }) =>
      draft?.trim() && !socialUrl(platform, draft) ? { ...rest, [platform]: draft } : rest,
    )

  // Render logic
  return (
    <>
      {ORDER.map((platform) => {
        const Logo = PLATFORM_LOGOS[platform]
        const url = savedUrl(platform)
        const draft = drafts[platform]
        const value = draft ?? (url ? socialText(platform, url) : '')
        const empty = value.trim() === ''
        const invalid = !empty && draft !== undefined && !socialUrl(platform, draft)
        const name = copy.platforms[platform]
        return (
          <div key={platform} className="flex flex-col gap-1">
            <div className="relative">
              <Logo
                aria-hidden
                className={cn(
                  'pointer-events-none absolute top-1/2 left-2.5 z-10 size-4 -translate-y-1/2',
                  empty && 'opacity-35 grayscale',
                )}
              />
              <Input
                value={value}
                aria-label={name}
                placeholder={name}
                aria-invalid={invalid || undefined}
                onChange={(e) => handleChange(platform, e.target.value)}
                onBlur={() => handleBlur(platform)}
                className={cn(FIELD_CONTROL, 'pl-8.5 text-caption md:text-caption')}
              />
            </div>
            {invalid ? (
              <p className="text-period leading-4 text-destructive">
                {platform === 'whatsapp' ? copy.invalidPhone : copy.invalid}
              </p>
            ) : null}
          </div>
        )
      })}
      <p className="text-period leading-4 text-muted-foreground">{copy.help}</p>
    </>
  )
}
