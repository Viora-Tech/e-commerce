'use client'

import {
  THEME_FONTS,
  THEME_PRESET_IDS,
  THEME_PRESETS,
  type ThemePresetId,
} from '@commerce/core/theme'
import { Button } from '@commerce/ui/shadcn/button'
import Link from 'next/link'
import { themesContent } from '@/data/themes'
import { useCopy } from '@/hooks/use-copy'
import { routes } from '@/lib/routes'

type DiscoverThemesProps = {
  /** Something is running: the Add buttons wait. */
  busy: boolean
  /** The preset whose Add is running, so only its button spins. */
  adding: ThemePresetId | null
  onAdd: (preset: ThemePresetId) => void
}

const rem = (px: number) => `${px / 16}rem`

/* Four product tiles in the drawn storefront. */
const TILES = [0, 1, 2, 3]

/**
 * Shopify's "Discover themes" grid: a big picture of each preset drawn in its own colours, type
 * and corners (a header, a headline with its button, four products), the name, "by <brand>"
 * (Shopify's "by Shopify") and Add, which puts it in Draft themes. The last tile is Shopify's "Explore more themes",
 * here the way in for a Shopify theme zip.
 */
export default function DiscoverThemes({ busy, adding, onAdd }: DiscoverThemesProps) {
  // Hooks
  const copy = useCopy(themesContent.library)
  const presets = useCopy(themesContent.presets)

  // Render logic
  return (
    <div className="grid gap-x-4 gap-y-6 sm:grid-cols-2 lg:grid-cols-3">
      {THEME_PRESET_IDS.map((id) => {
        const p = THEME_PRESETS[id]
        const label = presets.items[id].label
        const radius = rem(Math.min(p.shape.buttonRadius, 12))
        return (
          <div key={id} className="flex flex-col gap-2">
            <div
              aria-hidden="true"
              className="flex aspect-square flex-col gap-3 overflow-hidden rounded-xl border border-border p-4"
              style={{ backgroundColor: p.light.background, color: p.light.text }}
            >
              <span
                className="flex items-center justify-between border-b pb-2 text-caption font-semibold"
                style={{ borderColor: p.light.line }}
              >
                {label}
                <span className="flex gap-1.5">
                  <span
                    className="h-1.5 w-5 rounded-full"
                    style={{ backgroundColor: p.light.text }}
                  />
                  <span
                    className="h-1.5 w-5 rounded-full"
                    style={{ backgroundColor: p.light.text }}
                  />
                </span>
              </span>
              <span
                className="text-2xl leading-tight font-semibold"
                style={{ fontFamily: `"${THEME_FONTS[p.fonts.heading].label}"` }}
              >
                {presets.items[id].body}
              </span>
              <span
                className="h-6 w-20"
                style={{
                  backgroundColor: p.buttons.colour === 'brand' ? p.light.button : p.light.text,
                  borderRadius: radius,
                }}
              />
              <span className="mt-auto grid grid-cols-4 gap-2">
                {TILES.map((t) => (
                  <span
                    key={t}
                    className="aspect-[3/4] border"
                    style={{
                      borderColor: p.light.line,
                      backgroundColor: t === 1 ? p.light.accent : 'transparent',
                      borderRadius: rem(Math.min(p.shape.buttonRadius, 8)),
                    }}
                  />
                ))}
              </span>
            </div>
            <div className="flex items-start justify-between gap-3">
              <div className="flex min-w-0 flex-col">
                <span className="truncate text-body font-semibold text-ink-strong">{label}</span>
                <span className="text-body text-muted-foreground">{copy.presetBy}</span>
              </div>
              <Button
                variant="outline"
                size="sm"
                aria-label={copy.addPresetLabel(label)}
                disabled={busy}
                loading={adding === id}
                onClick={() => onAdd(id)}
              >
                {copy.addPresetTheme}
              </Button>
            </div>
          </div>
        )
      })}
      <div className="flex aspect-square flex-col justify-center gap-1 rounded-xl border border-border bg-card p-5">
        <h3 className="text-card-title text-ink-strong">{copy.bringHeading}</h3>
        <p className="text-body text-muted-foreground">{copy.importBody}</p>
        <div className="mt-3">
          <Button
            variant="outline"
            size="sm"
            nativeButton={false}
            render={<Link href={routes.onlineStore.themeImportNew()} />}
          >
            {copy.importAction}
          </Button>
        </div>
      </div>
    </div>
  )
}
