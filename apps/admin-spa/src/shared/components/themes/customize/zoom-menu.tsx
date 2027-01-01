'use client'

import { ChevronDown } from '@commerce/ui/icons'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuLabel,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuShortcut,
  DropdownMenuTrigger,
} from '@commerce/ui/shadcn/dropdown-menu'
import type { PreviewDevice } from '@/components/themes/theme-preview'
import { customizeContent } from '@/data/customize'
import { useCopy } from '@/hooks/use-copy'
import { modKey } from '@/lib/assistant-events'
import { PREVIEW_WIDTHS, useCanvasZoom, ZOOM_STEPS, zoomLabel } from '@/lib/customize-zoom'

type ZoomMenuProps = {
  /** A width belongs to a device: picking one switches to it. */
  onDevice: (device: PreviewDevice) => void
}

/** The chosen row: filled grey with the tick, as in every menu of the editor. */
const ROW = 'tabular-nums data-checked:bg-muted data-checked:font-medium'

/**
 * The top bar's "1440 · 100 %" button (Figma 1307:12305): the width the page is laid out at and
 * the canvas zoom. It opens Fit to window, the fixed zooms, then the common widths, each list
 * with a tick on the current one. A page wider than its device (Fit on a wide window) ticks no
 * width, since none of them is what is shown.
 */
export default function ZoomMenu({ onDevice }: ZoomMenuProps) {
  // Hooks
  const copy = useCopy(customizeContent.bar.zoom)
  const { zoom, mode, devicePx, setMode, setWidth } = useCanvasZoom()

  // Event handlers
  const handleZoom = (value: string) => setMode(value === 'fit' ? 'fit' : Number(value))

  const handleWidth = (value: string) => {
    const picked = PREVIEW_WIDTHS.find((w) => String(w.px) === value)
    if (!picked) return
    setWidth({ px: picked.px, device: picked.device })
    onDevice(picked.device)
  }

  // Render logic
  const px = Math.round(devicePx)
  const label = copy.label(px, zoomLabel(zoom))

  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        aria-label={label}
        title={label}
        className="flex h-8 shrink-0 items-center gap-1.5 rounded-lg bg-muted px-2.5 text-xs font-medium whitespace-nowrap text-foreground tabular-nums transition-colors duration-150 hover:bg-muted/70 focus-visible:ring-2 focus-visible:ring-ring/70 focus-visible:outline-none motion-reduce:transition-none"
      >
        {px} · {zoomLabel(zoom)}
        <ChevronDown aria-hidden className="size-3.5 shrink-0" />
      </DropdownMenuTrigger>
      <DropdownMenuContent align="center" className="max-h-(--available-height) w-54">
        <DropdownMenuGroup>
          <DropdownMenuLabel>{copy.zoom}</DropdownMenuLabel>
          <DropdownMenuRadioGroup value={String(mode)} onValueChange={handleZoom}>
            <DropdownMenuRadioItem value="fit" closeOnClick className={ROW}>
              {copy.fit}
              <DropdownMenuShortcut className="tracking-normal">{modKey()} 0</DropdownMenuShortcut>
            </DropdownMenuRadioItem>
            {ZOOM_STEPS.map((level) => (
              <DropdownMenuRadioItem key={level} value={String(level)} closeOnClick className={ROW}>
                {zoomLabel(level)}
              </DropdownMenuRadioItem>
            ))}
          </DropdownMenuRadioGroup>
        </DropdownMenuGroup>
        <DropdownMenuSeparator />
        <DropdownMenuGroup>
          <DropdownMenuLabel>{copy.width}</DropdownMenuLabel>
          <DropdownMenuRadioGroup value={String(px)} onValueChange={handleWidth}>
            {PREVIEW_WIDTHS.map((w) => (
              <DropdownMenuRadioItem
                key={w.px}
                value={String(w.px)}
                closeOnClick
                className={ROW}
              >{`${w.px} · ${copy.widths[w.name]}`}</DropdownMenuRadioItem>
            ))}
          </DropdownMenuRadioGroup>
        </DropdownMenuGroup>
      </DropdownMenuContent>
    </DropdownMenu>
  )
}
