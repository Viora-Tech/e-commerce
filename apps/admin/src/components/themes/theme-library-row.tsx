'use client'

import type { RolloutHold } from '@commerce/core'
import { Button } from '@commerce/ui/shadcn/button'
import Link from '@/components/layout/link'
import StatusChip from '@/components/layout/status-chip'
import RolloutHoldChip from '@/components/rollouts/rollout-hold-chip'
import { themeImportContent } from '@/data/theme-import'
import { themesContent } from '@/data/themes'
import { useCopy } from '@/hooks/use-copy'
import { formatWhen } from '@/lib/format-date'
import { routes } from '@/lib/routes'
import PublishSplitButton from './publish-split-button'
import ThemeActionsMenu, { type ThemeAction } from './theme-actions-menu'
import ThemeCoverPicture from './theme-cover-picture'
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
 * One draft theme, as Shopify's Draft themes rows: its home page picture, the name (with its
 * chips, where Shopify shows "Canvas") and "Last saved:", then Publish | ▾, Edit theme and the ⋯
 * (Preview, Rename | Duplicate, Edit code, Download, Import report | Version history | Delete).
 * Rows after the first get a rule that starts at the name, as Shopify's.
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

  // Render logic
  return (
    <li className="relative flex flex-wrap items-center gap-x-4 gap-y-3 p-4 not-first:before:absolute not-first:before:top-0 not-first:before:right-4 not-first:before:left-40 not-first:before:h-px not-first:before:bg-border">
      <ThemeCoverPicture
        name={theme.name}
        settings={theme.settings}
        picture={theme.thumbnailUrl}
        cover={theme.cover}
        covers={theme.covers}
        className="aspect-video w-32 shrink-0 rounded-lg border border-border"
        swatchClassName="p-2"
      />
      <div className="flex min-w-0 flex-1 basis-48 flex-col gap-0.5">
        <span className="flex min-w-0 flex-wrap items-center gap-2">
          <span className="truncate text-body font-semibold text-ink-strong">{theme.name}</span>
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
        <span className="text-body text-muted-foreground">
          {savedLine(copy, formatWhen(theme.updatedAt), theme.updatedBy)}
        </span>
      </div>
      <div className="flex items-center gap-2">
        {canPublish ? (
          <PublishSplitButton
            hold={hold}
            busy={busy}
            publishing={publishing}
            onPublish={onPublish}
          />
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
          reportHref={theme.imported ? routes.onlineStore.themeImport(theme.id) : undefined}
          disabled={busy}
          onAction={onAction}
        />
      </div>
    </li>
  )
}
