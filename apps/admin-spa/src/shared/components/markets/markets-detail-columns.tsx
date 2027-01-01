import type { ReactNode } from 'react'

type MarketsDetailColumnsProps = {
  /** The page's name above the main column ("International", "New market"); none on a rollout. */
  title?: ReactNode
  /** Solid badges after the title (Region, Active). */
  badges?: ReactNode
  main: ReactNode
  side?: ReactNode
}

/**
 * The body of Shopify's Markets detail pages: a centred 67.5rem column pair, the main column with
 * the name and badges on top, and a narrow 17.5rem side column that starts level with the name.
 * Stacks main then side below 64rem.
 */
export default function MarketsDetailColumns({
  title,
  badges,
  main,
  side,
}: MarketsDetailColumnsProps) {
  return (
    <div className="mx-auto grid w-full max-w-[67.5rem] items-start gap-6 lg:grid-cols-[minmax(0,1fr)_17.5rem] lg:gap-x-10">
      <div className="flex min-w-0 flex-col gap-6">
        {title ? (
          <div className="flex min-w-0 items-center gap-3">
            <h1 className="min-w-0 truncate text-page-title text-ink-strong">{title}</h1>
            {badges ? <div className="flex shrink-0 items-center gap-1.5">{badges}</div> : null}
          </div>
        ) : null}
        {main}
      </div>
      {side ? <div className="flex min-w-0 flex-col gap-6">{side}</div> : null}
    </div>
  )
}
