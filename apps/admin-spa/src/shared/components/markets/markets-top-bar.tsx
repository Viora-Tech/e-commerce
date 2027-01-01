import { ChevronLeftIcon, type IconComponent } from '@commerce/ui/icons'
import { Button } from '@commerce/ui/shadcn/button'
import type { ReactNode } from 'react'
import Link from '@/components/layout/link'

type MarketsTopBarProps = {
  /** The section this page sits in: "Markets", "Catalogs", "Rollouts". */
  section: { label: string; href: string; icon: IconComponent }
  /** Where the ‹ button leads; none on a section's own list. */
  back?: string | undefined
  /** This page after a slash ("Markets / Markets graph view"); none when a title row names it. */
  current?: string | undefined
  /** A badge after `current` (a new rollout's Draft). */
  badge?: ReactNode
  /** Buttons on the right (More actions, Create market). */
  actions?: ReactNode
}

/**
 * The slim bar at the top of Shopify's Markets pages: a square ‹ button, the section's icon and
 * name (a link back), then "/ this page" and its badge, and the page's buttons on the right.
 * Shopify has no big header with a summary line here; a detail page's name sits under this bar.
 */
export default function MarketsTopBar({
  section,
  back,
  current,
  badge,
  actions,
}: MarketsTopBarProps) {
  // Render logic
  const Icon = section.icon

  return (
    <div data-page-header="" className="flex min-h-8 flex-wrap items-center gap-2">
      <div className="flex min-w-0 flex-1 items-center gap-2 text-body">
        {back ? (
          <Button
            variant="ghost"
            size="icon"
            aria-label={section.label}
            className="size-7 rounded-lg"
            nativeButton={false}
            render={<Link href={back} />}
          >
            <ChevronLeftIcon aria-hidden="true" />
          </Button>
        ) : null}
        <Icon aria-hidden="true" className="size-4 shrink-0 text-muted-foreground" />
        {current ? (
          <>
            <Link
              href={section.href}
              className="shrink-0 text-muted-foreground transition-colors hover:text-foreground"
            >
              {section.label}
            </Link>
            <span aria-hidden="true" className="text-muted-foreground">
              /
            </span>
            <h1 className="min-w-0 truncate font-semibold text-ink-strong">{current}</h1>
            {badge}
          </>
        ) : back ? (
          <Link
            href={section.href}
            className="truncate text-muted-foreground transition-colors hover:text-foreground"
          >
            {section.label}
          </Link>
        ) : (
          <h1 className="truncate font-semibold text-ink-strong">{section.label}</h1>
        )}
      </div>
      {actions ? <div className="flex shrink-0 items-center gap-2">{actions}</div> : null}
    </div>
  )
}
