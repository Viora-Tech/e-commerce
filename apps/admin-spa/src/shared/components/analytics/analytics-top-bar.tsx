import { ChevronLeftIcon, type IconComponent } from '@commerce/ui/icons'
import { Button } from '@commerce/ui/shadcn/button'
import type { ReactNode } from 'react'
import Link from '@/components/layout/link'

type AnalyticsTopBarProps = {
  /** The section: "Analytics", "Reports", "Live view". */
  section: { label: string; href: string; icon: IconComponent }
  /** Where the ‹ button leads; none on a section's own page. */
  back?: string | undefined
  /** This page after a slash ("Reports / Total sales over time"). */
  current?: string | undefined
  /** Muted text after the title ("Refreshed today at 2:13 am", the live dot). */
  meta?: ReactNode
  /** Right after the title, always shown (Shopify's "Performance" view switcher). */
  after?: ReactNode
  /** Buttons on the right. */
  actions?: ReactNode
}

/**
 * The slim bar on top of Shopify's Analytics pages: the ‹ button on a detail page, the section's
 * icon and name, "/ this page", a muted note, and the page's buttons on the right. No big title
 * and no summary line, as in Shopify.
 */
export default function AnalyticsTopBar({
  section,
  back,
  current,
  meta,
  after,
  actions,
}: AnalyticsTopBarProps) {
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
          </>
        ) : (
          <h1 className="truncate font-semibold text-ink-strong">{section.label}</h1>
        )}
        {after}
        {meta ? (
          <span className="hidden shrink-0 items-center gap-1.5 text-muted-foreground sm:flex">
            {meta}
          </span>
        ) : null}
      </div>
      {actions ? <div className="flex shrink-0 items-center gap-2">{actions}</div> : null}
    </div>
  )
}
