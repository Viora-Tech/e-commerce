'use client'

import { Button } from '@commerce/ui/shadcn/button'
import { Card } from '@commerce/ui/shadcn/card'
import Link from '@/components/layout/link'
import StatusChip from '@/components/layout/status-chip'
import { themesContent } from '@/data/themes'
import { useCopy } from '@/hooks/use-copy'
import { formatWhen } from '@/lib/format-date'
import { routes } from '@/lib/routes'
import ThemeActionsMenu, { type ThemeAction } from './theme-actions-menu'
import ThemeCoverPicture from './theme-cover-picture'
import { previewUrl, savedLine, type ThemeItem } from './theme-types'

type CurrentThemeCardProps = {
  theme: ThemeItem
  origin: string
  busy: boolean
  onAction: (action: ThemeAction) => void
}

const ACTIONS = ['rename', 'duplicate', 'download', 'versions'] as const

/** "www.waimers.in" as Shopify titles the live theme: the store's address. */
function hostOf(origin: string): string {
  try {
    return new URL(origin).host
  } catch {
    return origin
  }
}

/**
 * The live theme, as Shopify's Online Store page opens: the storefront's picture across the whole
 * card (it opens the editor), and over its darkened foot the store's address, the theme's name
 * and when it was saved, a white Edit theme and a white ⋯.
 */
export default function CurrentThemeCard({ theme, origin, busy, onAction }: CurrentThemeCardProps) {
  // Hooks
  const copy = useCopy(themesContent.library)

  // Render logic
  const editorHref = routes.onlineStore.themeEditor(theme.id)
  return (
    <Card
      gap="none"
      inset="none"
      // Chrome draws the foot's backdrop blur past a rounded overflow clip, so its corners showed
      // a light speck: clip the whole card to its own radius.
      className="relative isolate overflow-hidden [clip-path:inset(0_round_var(--radius-lg))]"
    >
      <Link href={editorHref} aria-label={copy.editTheme} className="block">
        <ThemeCoverPicture
          name={theme.name}
          settings={theme.settings}
          picture={theme.thumbnailUrl}
          cover={theme.cover}
          covers={theme.covers}
          className="aspect-video w-full"
          swatchClassName="p-10"
        />
      </Link>
      {/* Shopify softens and darkens the picture's foot under the words. */}
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-x-0 bottom-0 h-1/3 backdrop-blur-md [mask-image:linear-gradient(to_top,black_55%,transparent)]"
      />
      <div className="pointer-events-none absolute inset-x-0 bottom-0 flex h-2/5 items-end bg-linear-to-t from-black/85 via-black/50 to-transparent">
        <div className="pointer-events-auto flex w-full flex-wrap items-end justify-between gap-4 px-6 pb-6">
          <div className="flex min-w-0 flex-col gap-1">
            <div className="flex min-w-0 flex-wrap items-center gap-2">
              <h2 className="min-w-0 truncate text-2xl leading-tight font-bold text-white">
                {hostOf(origin)}
              </h2>
              {theme.hasDraft ? (
                <StatusChip tone="attention" dot={false}>
                  <span title={copy.unsavedHelp}>{copy.unsaved}</span>
                </StatusChip>
              ) : null}
            </div>
            <p className="text-caption font-medium text-white/85">
              {copy.liveLine(
                theme.name,
                savedLine(copy, formatWhen(theme.updatedAt), theme.updatedBy),
              )}
            </p>
          </div>
          <div className="flex items-center gap-2">
            <Button
              variant="secondary"
              size="sm"
              className="h-7 rounded-lg bg-white px-3 text-caption font-semibold text-black hover:bg-white/90"
              nativeButton={false}
              render={<Link href={editorHref} />}
            >
              {copy.editTheme}
            </Button>
            <ThemeActionsMenu
              actions={ACTIONS}
              label={copy.liveActions}
              variant="bare"
              triggerClassName="flex size-7 items-center justify-center rounded-lg text-white transition-colors hover:bg-white/15 focus-visible:ring-2 focus-visible:ring-white/60 focus-visible:outline-none disabled:opacity-50"
              previewHref={previewUrl(origin, theme.previewToken)}
              codeHref={routes.onlineStore.themeCode(theme.id)}
              reportHref={theme.imported ? routes.onlineStore.themeImport(theme.id) : undefined}
              disabled={busy}
              onAction={onAction}
            />
          </div>
        </div>
      </div>
    </Card>
  )
}
