'use client'

import type { RolloutHold } from '@commerce/core'
import { Button } from '@commerce/ui/shadcn/button'
import Link from 'next/link'
import StatusChip from '@/components/layout/status-chip'
import RolloutHoldChip from '@/components/rollouts/rollout-hold-chip'
import { themeImportContent } from '@/data/theme-import'
import { themesContent } from '@/data/themes'
import { useCopy } from '@/hooks/use-copy'
import { formatWhen } from '@/lib/format-date'
import { routes } from '@/lib/routes'
import { useShownPicture } from '@/lib/use-shown-picture'
import ThemeActionsMenu, { type ThemeAction } from './theme-actions-menu'
import ThemeSwatch from './theme-swatch'
import { previewUrl, savedLine, type ThemeItem } from './theme-types'

type ThemeLibraryRowProps = {
  theme: ThemeItem
  /** The storefront origin, for the menu's Preview of this theme. */
  origin: string
  /** The unended rollout that will publish this theme. */
  hold?: RolloutHold | undefined
  busy: boolean
  /** This row's Publish is running: its button spins. */
  publishing?: boolean
  canPublish: boolean
  onPublish: () => void
  onAction: (action: ThemeAction) => void
}

const ACTIONS = ['rename', 'duplicate', 'download', 'versions', 'delete'] as const

/**
 * One draft theme, as Shopify's Draft themes rows: its home page picture, the name and when it
 * was saved, then Publish, Edit theme and the ⋯ (Preview, Rename, Duplicate, Edit code,
 * Download, Version history, Delete).
 */
export default function ThemeLibraryRow({
  theme,
  origin,
  hold,
  busy,
  publishing = false,
  canPublish,
  onPublish,
  onAction,
}: ThemeLibraryRowProps) {
  // Hooks
  const importCopy = useCopy(themeImportContent)
  const copy = useCopy(themesContent.library)
  const shot = useShownPicture(theme.thumbnailUrl)

  // Render logic
  const picture = shot ?? theme.cover
  return (
    <li className="flex flex-wrap items-center gap-x-4 gap-y-3 p-3 md:px-4">
      <span className="flex aspect-[104/68] w-26 shrink-0 overflow-hidden rounded-lg border border-border bg-muted">
        {picture ? (
          // biome-ignore lint/performance/noImgElement: a small stored webp from the store's storage.
          <img
            src={picture}
            alt={copy.thumbnail(theme.name)}
            loading="lazy"
            decoding="async"
            className={shot ? 'size-full object-cover object-top' : 'size-full object-cover'}
          />
        ) : (
          <ThemeSwatch
            theme={theme.settings}
            name={theme.name}
            className="size-full rounded-lg border-0 p-2"
          />
        )}
      </span>
      <div className="flex min-w-0 flex-1 basis-48 flex-col gap-0.5">
        <span className="flex min-w-0 flex-wrap items-center gap-2">
          <span className="truncate text-body font-medium text-ink-strong">{theme.name}</span>
          {theme.imported ? (
            <StatusChip tone="info" dot={false}>
              {importCopy.addPanel.title}
            </StatusChip>
          ) : null}
          <RolloutHoldChip hold={hold} />
          {theme.hasDraft ? (
            <StatusChip tone="attention" dot={false}>
              <span title={copy.unsavedHelp}>{copy.unsaved}</span>
            </StatusChip>
          ) : null}
        </span>
        <span className="text-caption font-normal text-muted-foreground">
          {savedLine(copy, formatWhen(theme.updatedAt), theme.updatedBy)}
          {theme.imported ? (
            <>
              {' · '}
              <Link
                href={routes.onlineStore.themeImport(theme.id)}
                className="text-foreground underline-offset-4 hover:underline"
              >
                {importCopy.reportLink}
              </Link>
            </>
          ) : null}
        </span>
      </div>
      <div className="flex items-center gap-2">
        {canPublish ? (
          <Button
            variant="outline"
            size="sm"
            disabled={busy}
            loading={publishing}
            onClick={onPublish}
          >
            {copy.publish}
          </Button>
        ) : null}
        <Button
          variant="outline"
          size="sm"
          nativeButton={false}
          render={<Link href={routes.onlineStore.themeEditor(theme.id)} />}
        >
          {copy.editTheme}
        </Button>
        <ThemeActionsMenu
          actions={ACTIONS}
          variant="plain"
          codeHref={routes.onlineStore.themeCode(theme.id)}
          previewHref={previewUrl(origin, theme.previewToken)}
          disabled={busy}
          onAction={onAction}
        />
      </div>
    </li>
  )
}
