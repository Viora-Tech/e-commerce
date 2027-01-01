'use client'

import {
  applyThemePreset,
  THEME_FONTS,
  THEME_PRESET_IDS,
  THEME_PRESETS,
  type Theme,
  type ThemePresetId,
} from '@commerce/core/theme'
import { cn } from '@commerce/ui/lib/utils'
import { useState } from 'react'
import { toast } from 'sonner'
import ConfirmDialog from '@/components/layout/confirm-dialog'
import { customizeThemeSettingsContent } from '@/data/customize-theme-settings'
import { themesContent } from '@/data/themes'
import { useCopy } from '@/hooks/use-copy'

type ThemePresetsProps = {
  theme: Theme
  onChange: (next: Theme) => void
}

const rem = (px: number) => `${px / 16}rem`

/**
 * Theme settings › Theme style (Figma "Editor sidebars · Shopify copy", frame 66): each preset as
 * a small page in its own colours, heading face and button, the current one ringed. Picking one
 * asks first, as it replaces the merchant's own colours and fonts, then a toast offers Undo
 * (frame 35). Reset goes back to the current preset.
 */
export default function ThemePresets({ theme, onChange }: ThemePresetsProps) {
  // Hooks
  const copy = useCopy(customizeThemeSettingsContent.style)
  const labels = useCopy(themesContent.presets)
  /** The preset being asked about; kept while the dialog closes, so its words stay. */
  const [asked, setAsked] = useState<ThemePresetId>(theme.preset)
  const [resetting, setResetting] = useState(false)
  const [asking, setAsking] = useState(false)

  // Event handlers
  const handleAsk = (id: ThemePresetId) => {
    setAsked(id)
    setResetting(id === theme.preset)
    setAsking(true)
  }

  const handleApply = () => {
    const before = theme
    onChange(applyThemePreset(theme, asked))
    toast(copy.applied(labels.items[asked].label), {
      action: { label: copy.undo, onClick: () => onChange(before) },
    })
  }

  // Render logic
  const changed = JSON.stringify(applyThemePreset(theme, theme.preset)) !== JSON.stringify(theme)
  const name = labels.items[asked].label

  return (
    <>
      <div className="grid grid-cols-2 gap-x-2 gap-y-2.5">
        {THEME_PRESET_IDS.map((id) => {
          const p = THEME_PRESETS[id]
          const active = theme.preset === id
          return (
            <button
              key={id}
              type="button"
              aria-pressed={active}
              onClick={() => {
                if (!active || changed) handleAsk(id)
              }}
              className="group/tile flex flex-col gap-1 rounded-lg text-left focus-visible:outline-none"
            >
              <span
                aria-hidden
                className={cn(
                  'flex h-19 w-full flex-col items-start gap-1.5 rounded-lg border p-2.5 transition-shadow duration-150 group-focus-visible/tile:ring-2 group-focus-visible/tile:ring-ring motion-reduce:transition-none',
                  active
                    ? 'border-foreground ring-1 ring-foreground'
                    : 'border-border group-hover/tile:border-border-strong',
                )}
                style={{ backgroundColor: p.light.background, color: p.light.text }}
              >
                <span
                  className="text-base leading-5 font-semibold"
                  style={{ fontFamily: `"${THEME_FONTS[p.fonts.heading].label}"` }}
                >
                  {copy.sample}
                </span>
                <span className="h-1 w-3/4 rounded-full bg-current opacity-30" />
                <span
                  className="h-3 w-10"
                  style={{
                    backgroundColor: p.buttons.colour === 'brand' ? p.light.button : p.light.text,
                    borderRadius: rem(Math.min(p.shape.buttonRadius, 12)),
                  }}
                />
              </span>
              <span
                className={cn('text-period leading-4 text-foreground', active && 'font-semibold')}
              >
                {labels.items[id].label}
              </span>
            </button>
          )
        })}
      </div>
      <button
        type="button"
        onClick={() => handleAsk(theme.preset)}
        disabled={!changed}
        className="w-fit rounded-sm text-period leading-4 font-medium text-foreground underline underline-offset-3 focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none disabled:text-muted-foreground disabled:no-underline"
      >
        {copy.resetTo(labels.items[theme.preset].label)}
      </button>
      <ConfirmDialog
        open={asking}
        onOpenChange={setAsking}
        title={resetting ? copy.resetTitle(name) : copy.confirmTitle(name)}
        body={copy.confirmBody}
        confirmLabel={resetting ? copy.reset : copy.apply}
        tone="default"
        onConfirm={handleApply}
      />
    </>
  )
}
