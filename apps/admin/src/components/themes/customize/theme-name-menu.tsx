'use client'

import { ChevronDown, ExternalLink, FieldText, LinkIcon, Pencil, Store } from '@commerce/ui/icons'
import { cn } from '@commerce/ui/lib/utils'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@commerce/ui/shadcn/dropdown-menu'
import { useState } from 'react'
import Link from '@/components/layout/link'
import { themesContent } from '@/data/themes'
import { themeNameMenuContent, themeShareContent } from '@/data/themes-page'
import { useCopy } from '@/hooks/use-copy'
import { CHROME_FOCUS, CHROME_TRANSITION } from '@/lib/customize-chrome'
import { displayThemeName } from '@/lib/customize-theme-name'
import { routes } from '@/lib/routes'
import SharePreviewDialog from '../share-preview-dialog'
import { previewAddress, type ThemeItem } from '../theme-types'
import RenameThemeDialog from './rename-theme-dialog'

type ThemeNameMenuProps = {
  record: ThemeItem
  /** The storefront preview of the page on the canvas. */
  previewHref: string
  /** This theme's Edit code page. */
  codeHref: string
  onRecord: (record: ThemeItem) => void
}

const ICON = 'size-4 text-muted-foreground'

/**
 * The theme's name in the top bar opens a menu (Figma "Editor sidebars · Shopify copy", frame
 * 76): Preview in a new tab, Share preview, then Rename and Edit code, then Back to themes. The
 * live theme has no Share preview: its preview is the store itself.
 */
export default function ThemeNameMenu({
  record,
  previewHref,
  codeHref,
  onRecord,
}: ThemeNameMenuProps) {
  // Hooks
  const copy = useCopy(themeNameMenuContent)
  const share = useCopy(themeShareContent)
  const editor = useCopy(themesContent.editor)
  const library = useCopy(themesContent.library)
  const [renaming, setRenaming] = useState(false)
  const [sharing, setSharing] = useState(false)

  // Render logic
  const name = displayThemeName(record.name)
  return (
    <>
      <h1 className="min-w-0 normal-case">
        <DropdownMenu>
          <DropdownMenuTrigger
            title={copy.label(name)}
            className={cn(
              'flex h-8 max-w-full min-w-0 items-center gap-1.5 rounded-lg px-2 text-caption leading-5 font-medium text-foreground hover:bg-muted/60 data-[popup-open]:bg-muted/60',
              CHROME_TRANSITION,
              CHROME_FOCUS,
            )}
          >
            <span className="truncate">{name}</span>
            <ChevronDown aria-hidden className="size-3.5 shrink-0 text-muted-foreground" />
          </DropdownMenuTrigger>
          <DropdownMenuContent align="start" className="w-60">
            <DropdownMenuItem render={<a href={previewHref} target="_blank" rel="noreferrer" />}>
              <ExternalLink aria-hidden className={ICON} />
              {copy.newTab}
            </DropdownMenuItem>
            {record.role === 'main' ? null : (
              <DropdownMenuItem onClick={() => setSharing(true)}>
                <LinkIcon aria-hidden className={ICON} />
                {share.action}
              </DropdownMenuItem>
            )}
            <DropdownMenuSeparator />
            <DropdownMenuItem onClick={() => setRenaming(true)}>
              <FieldText aria-hidden className={ICON} />
              {library.rename}
            </DropdownMenuItem>
            <DropdownMenuItem render={<Link href={codeHref} />}>
              <Pencil aria-hidden className={ICON} />
              {library.editCode}
            </DropdownMenuItem>
            <DropdownMenuSeparator />
            <DropdownMenuItem render={<Link href={routes.onlineStore.themes()} />}>
              <Store aria-hidden className={ICON} />
              {editor.back}
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      </h1>
      <RenameThemeDialog
        open={renaming}
        record={record}
        onClose={() => setRenaming(false)}
        onRecord={onRecord}
      />
      {sharing ? (
        <SharePreviewDialog
          theme={record}
          {...previewAddress(previewHref)}
          onClose={() => setSharing(false)}
        />
      ) : null}
    </>
  )
}
