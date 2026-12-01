'use client'

import { Button } from '@commerce/ui/shadcn/button'
import { Card } from '@commerce/ui/shadcn/card'
import Link from 'next/link'
import StatusChip from '@/components/layout/status-chip'
import { themeImportContent } from '@/data/theme-import'
import { themesContent } from '@/data/themes'
import { useCopy } from '@/hooks/use-copy'
import { formatWhen } from '@/lib/format-date'
import { routes } from '@/lib/routes'
import ThemeActionsMenu, { type ThemeAction } from './theme-actions-menu'
import ThemePreviewStage from './theme-preview-stage'
import { previewUrl, savedLine, type ThemeItem } from './theme-types'

type CurrentThemeCardProps = {
  theme: ThemeItem
  origin: string
  busy: boolean
  onAction: (action: ThemeAction) => void
}

const ACTIONS = ['rename', 'duplicate', 'download', 'versions'] as const

/** "https://www.waimers.in" as Shopify titles the live theme: the store's address. */
function hostOf(origin: string): string {
  try {
    return new URL(origin).host
  } catch {
    return origin
  }
}

/**
 * The live theme, as Shopify's Online Store page opens: the storefront picture across the card,
 * then the store's address as the title, the theme's name and when it was saved, Edit theme and
 * the ⋯ (Preview, Rename, Duplicate, Edit code, Download, Version history).
 */
export default function CurrentThemeCard({ theme, origin, busy, onAction }: CurrentThemeCardProps) {
  // Hooks
  const copy = useCopy(themesContent.library)
  const importCopy = useCopy(themeImportContent)

  // Render logic
  return (
    <Card gap="none" inset="none">
      <ThemePreviewStage
        name={theme.name}
        origin={origin}
        settings={theme.settings}
        picture={theme.thumbnailUrl}
        cover={theme.cover}
        covers={theme.covers}
      />
      <div className="flex flex-wrap items-center justify-between gap-4 px-4 py-4 md:px-5">
        <div className="flex min-w-0 flex-col gap-0.5">
          <div className="flex min-w-0 flex-wrap items-center gap-2">
            <h2 className="min-w-0 truncate text-section-title font-semibold text-ink-strong">
              {hostOf(origin)}
            </h2>
            {theme.imported ? (
              <StatusChip tone="info" dot={false}>
                {importCopy.badge}
              </StatusChip>
            ) : null}
            {theme.hasDraft ? (
              <StatusChip tone="attention" dot={false}>
                <span title={copy.unsavedHelp}>{copy.unsaved}</span>
              </StatusChip>
            ) : null}
          </div>
          <p className="text-caption text-muted-foreground">
            {copy.liveLine(
              theme.name,
              savedLine(copy, formatWhen(theme.updatedAt), theme.updatedBy),
            )}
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
          </p>
        </div>
        <div className="flex items-center gap-2">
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
            label={copy.liveActions}
            variant="plain"
            previewHref={previewUrl(origin, theme.previewToken)}
            codeHref={routes.onlineStore.themeCode(theme.id)}
            disabled={busy}
            onAction={onAction}
          />
        </div>
      </div>
    </Card>
  )
}
