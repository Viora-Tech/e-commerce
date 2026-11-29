import type { ReactNode } from 'react'

type SideSectionProps = {
  title: ReactNode
  /** A small control beside the title, such as the Notes pencil. */
  action?: ReactNode
  children: ReactNode
}

/**
 * One block of the gift card pages' right column. Shopify lays these out without cards, one
 * under the other with a rule between, so they are plain sections rather than DataCards.
 */
export default function SideSection({ title, action, children }: SideSectionProps) {
  return (
    <section className="flex flex-col gap-2 border-border border-b pb-4 last:border-b-0">
      <div className="flex min-h-7 items-center justify-between gap-2">
        <h2 className="text-body-strong text-ink-strong">{title}</h2>
        {action}
      </div>
      {children}
    </section>
  )
}
