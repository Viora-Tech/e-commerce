'use client'

import { X } from '@commerce/ui/icons'
import { cn } from '@commerce/ui/lib/utils'
import { Tooltip, TooltipContent, TooltipTrigger } from '@commerce/ui/shadcn/tooltip'
import type { ReactNode } from 'react'
import Link from '@/components/layout/link'
import { analyticsDashboardContent } from '@/data/analytics-dashboard'
import { useCopy } from '@/hooks/use-copy'
import { DASH_CARD, DASH_TITLE } from './analytics-styles'

type DashCardProps = {
  title: string
  /** The definition the title's tooltip shows. */
  help?: string | undefined
  /** The report the title opens, as Shopify's card titles do. */
  href?: string | undefined
  /** The big figure under the title ("₹2,699"). */
  value?: ReactNode
  /** Nothing to draw: the card shows "No data for this date range". */
  empty?: boolean
  /** Text in place of the default empty line. */
  emptyText?: ReactNode
  /** Customize mode: an × in the corner hides the card. */
  onHide?: (() => void) | undefined
  loading?: boolean
  className?: string
  children?: ReactNode
}

/**
 * One card of Shopify's analytics dashboard: a small bold title with a dotted underline (hover
 * for its definition, click for the report), an optional big figure, then the chart or list,
 * or "No data for this date range" centred. Kept as our separate card with gaps around it.
 */
export default function DashCard({
  title,
  help,
  href,
  value,
  empty,
  emptyText,
  onHide,
  loading,
  className,
  children,
}: DashCardProps) {
  // Hooks
  const copy = useCopy(analyticsDashboardContent)

  // Render logic
  const heading = href ? (
    <Link href={href} className={cn(DASH_TITLE, 'hover:text-primary')}>
      {title}
    </Link>
  ) : (
    <span className={DASH_TITLE}>{title}</span>
  )

  return (
    <section
      aria-label={title}
      aria-busy={loading || undefined}
      className={cn(
        DASH_CARD,
        'min-h-[13rem] transition-opacity duration-150',
        loading && 'opacity-60',
        className,
      )}
    >
      <div className="flex items-start justify-between gap-2">
        {help ? (
          <Tooltip>
            <TooltipTrigger render={<span className="min-w-0" />}>{heading}</TooltipTrigger>
            <TooltipContent side="top" align="start" className="max-w-[18rem]">
              <p className="font-semibold">{title}</p>
              <p>{help}</p>
            </TooltipContent>
          </Tooltip>
        ) : (
          heading
        )}
        {onHide ? (
          <button
            type="button"
            onClick={onHide}
            aria-label={copy.hideCard(title)}
            className="flex size-6 shrink-0 items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
          >
            <X className="size-4" aria-hidden="true" />
          </button>
        ) : null}
      </div>
      {value !== undefined && !empty ? (
        <p className="text-section-title font-semibold text-ink-strong tabular-nums">{value}</p>
      ) : null}
      {empty ? (
        <div className="flex flex-1 items-center justify-center py-8 text-center text-body text-muted-foreground">
          {emptyText ?? copy.noData}
        </div>
      ) : (
        <div className="flex min-h-0 flex-1 flex-col">{children}</div>
      )}
    </section>
  )
}
