'use client'

import type { RolloutHold } from '@commerce/core'
import { Button } from '@commerce/ui/shadcn/button'
import Link from '@/components/layout/link'
import StatusChip from '@/components/layout/status-chip'
import RolloutHoldChip from '@/components/rollouts/rollout-hold-chip'
import { themeImportContent } from '@/data/theme-import'
import { themesContent } from '@/data/themes'
import { themesPageContent } from '@/data/themes-page'
import { useCopy } from '@/hooks/use-copy'
import { routes } from '@/lib/routes'
import ThemeActionsMenu, { type ThemeAction } from './theme-actions-menu'
import ThemeCoverPicture from './theme-cover-picture'
import ThemeSavedLine from './theme-saved-line'
import type { ThemeItem } from './theme-types'

type ThemeLibraryRowProps = {
  theme: ThemeItem
  /** The unended rollout that will publish this theme. */
  hold?: RolloutHold | undefined
  busy: boolean
  canPublish: boolean
  onAction: (action: ThemeAction) => void
}

const ACTIONS = ['preview', 'rename', 'duplicate', 'download', 'versions', 'delete'] as const

/**
 * One draft theme in the Theme library (Figma "Editor sidebars · Shopify copy", frame 72): its
 * home page picture, the name with Draft (and, when they apply, its import, rollout and unsaved
 * chips) over when it was saved, then Customize and the ⋯, which holds Publish.
 */
export default function ThemeLibraryRow({
  theme,
  hold,
  busy,
  canPublish,
  onAction,
}: ThemeLibraryRowProps) {
  // Hooks
  const importCopy = useCopy(themeImportContent)
  const copy = useCopy(themesContent.library)
  const page = useCopy(themesPageContent)

  // Render logic
  return (
    <li className="flex flex-wrap items-center gap-x-3.5 gap-y-3 border-t border-border px-4 py-3">
      <ThemeCoverPicture
        name={theme.name}
        settings={theme.settings}
        picture={theme.thumbnailUrl}
        cover={theme.cover}
        covers={theme.covers}
        className="aspect-video w-24 shrink-0 rounded-md border border-border"
        swatchClassName="p-2 *:first:line-clamp-1 *:first:text-period"
      />
      <div className="flex min-w-0 flex-1 basis-48 flex-col gap-0.5">
        <span className="flex min-w-0 flex-wrap items-center gap-2">
          <span className="truncate text-body font-semibold text-ink-strong">{theme.name}</span>
          <StatusChip dot={false}>{page.draft}</StatusChip>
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
        <ThemeSavedLine
          at={theme.updatedAt}
          by={theme.updatedBy}
          className="text-caption text-muted-foreground"
        />
      </div>
      <div className="flex items-center gap-3">
        <Button
          variant="outline"
          size="sm"
          nativeButton={false}
          render={<Link href={routes.onlineStore.themeEditor(theme.id)} />}
        >
          {copy.customize}
        </Button>
        <ThemeActionsMenu
          actions={canPublish ? [...ACTIONS, 'publish'] : ACTIONS}
          codeHref={routes.onlineStore.themeCode(theme.id)}
          reportHref={theme.imported ? routes.onlineStore.themeImport(theme.id) : undefined}
          disabled={busy}
          onAction={onAction}
        />
      </div>
    </li>
  )
}
