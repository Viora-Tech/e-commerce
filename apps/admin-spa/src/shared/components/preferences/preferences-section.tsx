import { cn } from '@commerce/ui/lib/utils'
import type { ReactNode } from 'react'

type PreferencesSectionProps = {
  title: string
  /** A line under the heading, outside the box (Shopify's "Enabling hCaptcha can protect…"). */
  description?: string | undefined
  /** Controls on the heading's right. */
  action?: ReactNode
  /** The anchor other pages link to (`#password`). */
  id?: string | undefined
  className?: string
  children: ReactNode
}

/**
 * A section of Shopify's Preferences page: the heading (and its line) above the box, not inside
 * it. Our signature stays: the box is one of our separate cards.
 */
export default function PreferencesSection({
  title,
  description,
  action,
  id,
  className,
  children,
}: PreferencesSectionProps) {
  return (
    <section id={id} className="flex scroll-mt-6 flex-col gap-2">
      <div className="flex min-h-7 items-start gap-3">
        <div className="flex min-w-0 flex-1 flex-col gap-0.5">
          <h2 className="text-card-title text-ink-strong">{title}</h2>
          {description ? <p className="text-body text-muted-foreground">{description}</p> : null}
        </div>
        {action}
      </div>
      <div className={cn('flex flex-col gap-4 rounded-xl border bg-card p-4 shadow-xs', className)}>
        {children}
      </div>
    </section>
  )
}
