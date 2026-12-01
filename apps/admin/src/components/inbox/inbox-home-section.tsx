import type { ReactNode } from 'react'

type InboxHomeSectionProps = {
  id: string
  title: string
  /** Buttons on the heading's right (Agent's Edit and Training). */
  actions?: ReactNode
  children: ReactNode
}

/** A heading above its card, as on every Shopify Inbox home section. */
export default function InboxHomeSection({ id, title, actions, children }: InboxHomeSectionProps) {
  return (
    <section className="flex flex-col gap-2" aria-labelledby={id}>
      <div className="flex min-h-8 items-center justify-between gap-2">
        <h2 id={id} className="text-body font-semibold text-ink-strong">
          {title}
        </h2>
        {actions ? <div className="flex items-center gap-2">{actions}</div> : null}
      </div>
      {children}
    </section>
  )
}
