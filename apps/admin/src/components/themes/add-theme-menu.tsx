'use client'

import { Palette, Plus, Upload } from '@commerce/ui/icons'
import { Button } from '@commerce/ui/shadcn/button'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@commerce/ui/shadcn/dropdown-menu'
import Link from '@/components/layout/link'
import { themesPageContent } from '@/data/themes-page'
import { useCopy } from '@/hooks/use-copy'
import { routes } from '@/lib/routes'

type AddThemeMenuProps = {
  disabled?: boolean
  /** Opens the Add theme dialog: our presets, Blocks, an empty theme. */
  onPreset: () => void
}

const ICON = 'mt-0.5 size-4 text-muted-foreground'

/**
 * "+ Add theme" at the top right of Themes (Figma "Editor sidebars · Shopify copy", frame 72).
 * The frame's Theme store is our presets, and its Upload and Import from Shopify are one thing
 * here: the Shopify theme zip.
 */
export default function AddThemeMenu({ disabled = false, onPreset }: AddThemeMenuProps) {
  // Hooks
  const copy = useCopy(themesPageContent)

  // Render logic
  return (
    <DropdownMenu>
      <DropdownMenuTrigger render={<Button size="sm" />} disabled={disabled}>
        <Plus aria-hidden />
        {copy.addTheme}
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-64">
        <DropdownMenuItem className="items-start" onClick={onPreset}>
          <Palette aria-hidden className={ICON} />
          <span className="flex flex-col">
            {copy.fromPreset}
            <span className="text-caption text-muted-foreground">{copy.fromPresetHelp}</span>
          </span>
        </DropdownMenuItem>
        <DropdownMenuItem
          className="items-start"
          render={<Link href={routes.onlineStore.themeImportNew()} />}
        >
          <Upload aria-hidden className={ICON} />
          <span className="flex flex-col">
            {copy.fromShopify}
            <span className="text-caption text-muted-foreground">{copy.fromShopifyHelp}</span>
          </span>
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  )
}
