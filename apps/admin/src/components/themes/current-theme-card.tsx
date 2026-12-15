'use client'

import { Button } from '@commerce/ui/shadcn/button'
import { Card } from '@commerce/ui/shadcn/card'
import Link from '@/components/layout/link'
import StatusChip from '@/components/layout/status-chip'
import { themesContent } from '@/data/themes'
import { themesPageContent } from '@/data/themes-page'
import { useCopy } from '@/hooks/use-copy'
import { routes } from '@/lib/routes'
import ThemeActionsMenu, { type ThemeAction } from './theme-actions-menu'
import ThemeCoverPicture from './theme-cover-picture'
import ThemeSavedLine from './theme-saved-line'
import { previewUrl, type ThemeItem } from './theme-types'

type CurrentThemeCardProps = {
  theme: ThemeItem
  origin: string
  busy: boolean
  onAction: (action: ThemeAction) => void
}

const ACTIONS = ['rename', 'duplicate', 'download', 'versions'] as const

/**
 * The live theme (Figma "Editor sidebars · Shopify copy", frame 72): its home page picture, 2:1,
 * on the left (it opens the editor); "Current theme", the name with Live, when it was saved, a
 * dark Customize and the ⋯ on the right. On a phone the words go under the picture.
 */
export default function CurrentThemeCard({ theme, origin, busy, onAction }: CurrentThemeCardProps) {
  // Hooks
  const copy = useCopy(themesContent.library)
  const page = useCopy(themesPageContent)

  // Render logic
  const editorHref = routes.onlineStore.themeEditor(theme.id)
  return (
    <Card gap={5} inset={4} className="sm:flex-row">
      <Link
        href={editorHref}
        aria-label={copy.customize}
        className="block w-full shrink-0 rounded-lg outline-none focus-visible:ring-2 focus-visible:ring-ring sm:w-80"
      >
        <ThemeCoverPicture
          name={theme.name}
          settings={theme.settings}
          picture={theme.thumbnailUrl}
          cover={theme.cover}
          covers={theme.covers}
          className="aspect-[2/1] w-full rounded-lg border border-border"
          swatchClassName="p-6"
        />
      </Link>
      <div className="flex min-w-0 flex-1 flex-col items-start gap-2">
        <p className="text-caption text-muted-foreground">{page.currentTheme}</p>
        <div className="flex max-w-full min-w-0 flex-wrap items-center gap-2">
          <h2 className="min-w-0 truncate text-lg leading-tight font-semibold text-ink-strong">
            {theme.name}
          </h2>
          <StatusChip tone="success" dot={false}>
            {copy.live}
          </StatusChip>
          {theme.hasDraft ? (
            <StatusChip tone="attention" dot={false}>
              <span title={copy.unsavedHelp}>{copy.unsaved}</span>
            </StatusChip>
          ) : null}
        </div>
        <ThemeSavedLine
          at={theme.updatedAt}
          by={theme.updatedBy}
          className="text-caption text-muted-foreground"
        />
        <div className="flex items-center gap-2 pt-2">
          <Button size="sm" nativeButton={false} render={<Link href={editorHref} />}>
            {copy.customize}
          </Button>
          <ThemeActionsMenu
            actions={ACTIONS}
            label={copy.liveActions}
            previewHref={previewUrl(origin, theme.previewToken)}
            codeHref={routes.onlineStore.themeCode(theme.id)}
            reportHref={theme.imported ? routes.onlineStore.themeImport(theme.id) : undefined}
            disabled={busy}
            onAction={onAction}
          />
        </div>
      </div>
    </Card>
  )
}
