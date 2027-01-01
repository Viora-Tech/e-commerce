import type { ReactNode } from 'react'

type CustomerCardSectionProps = {
  title: string
  /** Small buttons on the right of the section title (Edit, Add). */
  action?: ReactNode
  children: ReactNode
}

/** One titled part of the Customer card: contact information, default address, marketing. */
export default function CustomerCardSection({ title, action, children }: CustomerCardSectionProps) {
  // Render logic
  return (
    <section className="flex flex-col gap-2 py-4 first:pt-0 last:pb-0">
      <div className="flex min-h-8 items-center justify-between gap-2">
        <h3 className="text-body font-medium">{title}</h3>
        {action ? <div className="flex items-center gap-1">{action}</div> : null}
      </div>
      {children}
    </section>
  )
}
