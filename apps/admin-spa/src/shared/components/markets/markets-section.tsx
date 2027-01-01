import { cn } from '@commerce/ui/lib/utils'
import type { ReactNode } from 'react'

type MarketsSectionProps = {
  title: ReactNode
  /** `main`: a section heading ("Customized", "Pricing"). `side`: the side column's small label. */
  size?: 'main' | 'side'
  /** Controls on the heading's right (Products' "Automatically include new products"). */
  action?: ReactNode
  /** False for a bare list under the heading (Inherited); the default draws the card. */
  card?: boolean
  className?: string
  children: ReactNode
}

/**
 * A section of Shopify's Markets pages: the heading sits above the box, not inside it. Our
 * signature stays: the box is one of our separate cards.
 */
export default function MarketsSection({
  title,
  size = 'main',
  action,
  card = true,
  className,
  children,
}: MarketsSectionProps) {
  return (
    <section className="flex flex-col gap-2">
      <div className="flex min-h-7 items-center gap-3">
        <h2
          className={cn(
            'min-w-0 flex-1 truncate text-ink-strong',
            size === 'main' ? 'text-card-title' : 'text-body font-medium',
          )}
        >
          {title}
        </h2>
        {action}
      </div>
      {card ? (
        <div className={cn('overflow-hidden rounded-xl border bg-card shadow-xs', className)}>
          {children}
        </div>
      ) : (
        children
      )}
    </section>
  )
}
