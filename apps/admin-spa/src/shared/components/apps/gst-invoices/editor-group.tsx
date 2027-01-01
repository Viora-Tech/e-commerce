import type { ReactNode } from 'react'

type EditorGroupProps = {
  title: string
  body: string
  children: ReactNode
}

/** One card of a GST settings page: a title, a line on what it is for, then its fields. */
export default function EditorGroup({ title, body, children }: EditorGroupProps) {
  return (
    <section className="flex flex-col rounded-[0.75rem] border border-border bg-card">
      <header className="flex flex-col gap-0.5 px-4 py-3.5">
        <h2 className="text-body font-medium text-foreground">{title}</h2>
        <p className="text-caption text-muted-foreground">{body}</p>
      </header>
      <div className="flex flex-col gap-4 border-t border-border px-4 py-4">{children}</div>
    </section>
  )
}
