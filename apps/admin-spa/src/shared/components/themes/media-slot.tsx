'use client'

import type { ThemeMediaRef } from '@commerce/core/theme'
import { cn } from '@commerce/ui/lib/utils'
import { Button } from '@commerce/ui/shadcn/button'
import { useState } from 'react'
import Image from '@/components/layout/app-image'
import MediaPickDialog from '@/components/media/media-pick-dialog'
import { customizeThemeSettingsContent } from '@/data/customize-theme-settings'
import { useCopy } from '@/hooks/use-copy'

type MediaSlotProps = {
  label: string
  value: ThemeMediaRef | null
  /** A wide tile for a logo, a small square for the browser tab's icon. */
  shape: 'wide' | 'icon'
  /** A dark tile, for a logo drawn on dark pages. */
  onDark?: boolean | undefined
  /** A short grey note beside the button: the size to use, or what an empty one does. */
  note?: string | undefined
  /** The note's longer words, on hover. */
  noteTitle?: string | undefined
  onChange: (value: ThemeMediaRef | null) => void
}

/**
 * One brand picture of Theme settings › Logo and favicon (Figma "Editor sidebars · Shopify copy",
 * frame 62): its name, then the picture with Change and Remove beside it, or Select when empty.
 */
export default function MediaSlot({
  label,
  value,
  shape,
  onDark = false,
  note,
  noteTitle,
  onChange,
}: MediaSlotProps) {
  // Hooks
  const copy = useCopy(customizeThemeSettingsContent.brand)
  const [picking, setPicking] = useState(false)

  // Event handlers
  const handlePick = (media: { id: string; url: string } | null) => {
    setPicking(false)
    if (media) onChange({ mediaId: media.id, url: media.url })
  }

  // Render logic
  const icon = shape === 'icon'
  return (
    <div className="flex flex-col gap-2">
      <span className="text-caption leading-[1.1875rem] font-medium text-foreground">{label}</span>
      <div className="flex min-w-0 items-center gap-2.5">
        {value ? (
          <span
            className={cn(
              'flex shrink-0 items-center justify-center overflow-hidden rounded-lg border border-border',
              icon ? 'size-8 p-1' : 'h-11 w-28 px-2 py-1',
              onDark ? 'bg-neutral-900' : 'bg-white',
            )}
          >
            <Image
              src={value.url}
              alt=""
              width={icon ? 64 : 224}
              height={icon ? 64 : 88}
              className="size-full object-contain"
            />
          </span>
        ) : null}
        <Button
          type="button"
          variant="outline"
          size="sm"
          aria-label={value ? copy.changeOf(label) : copy.selectOf(label)}
          onClick={() => setPicking(true)}
        >
          {value ? copy.change : copy.select}
        </Button>
        {value ? (
          <Button
            type="button"
            variant="ghost"
            size="sm"
            aria-label={copy.removeOf(label)}
            onClick={() => onChange(null)}
            className="px-1.5 text-muted-foreground"
          >
            {copy.remove}
          </Button>
        ) : null}
        {note ? (
          <span className="min-w-0 truncate text-period text-muted-foreground" title={noteTitle}>
            {note}
          </span>
        ) : null}
      </div>
      <MediaPickDialog
        open={picking}
        title={copy.selectOf(label)}
        empty={copy.emptyLibrary}
        onClose={() => setPicking(false)}
        onPick={handlePick}
      />
    </div>
  )
}
