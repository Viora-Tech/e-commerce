'use client'

import { THEME_PRESET_IDS, type ThemePresetId } from '@commerce/core/theme'
import { Button } from '@commerce/ui/shadcn/button'
import Image from '@/components/layout/app-image'
import Link from '@/components/layout/link'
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

/**
 * Shopify's "Discover themes" grid: a square picture of each preset's storefront (from
 * public/themes/presets/<id>.webp), the name, "by <brand>"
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
        const label = presets.items[id].label
        return (
          <div key={id} className="flex flex-col gap-2">
            <Image
              src={`/themes/presets/${id}.webp`}
              alt={copy.presetPreviewAlt(label)}
              width={800}
              height={800}
              sizes="(min-width: 64rem) 33vw, (min-width: 40rem) 50vw, 100vw"
              className="aspect-square w-full rounded-xl border border-border bg-muted object-cover"
            />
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
