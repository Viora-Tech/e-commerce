type CartsLiveEmptyProps = {
  title: string
  body: string
}

const LINES = ['w-3/4', 'w-1/2', 'w-2/3']

/**
 * Upcart's "No live cart" card: a dashed box with a small drawn cart drawer (a page with a
 * panel of rows sliding in from the right) beside the title and one line.
 */
export default function CartsLiveEmpty({ title, body }: CartsLiveEmptyProps) {
  // Render logic
  return (
    <div className="flex items-center gap-6 overflow-hidden rounded-xl border border-dashed border-line bg-muted/40 px-6 max-sm:flex-col max-sm:items-start max-sm:py-5">
      <div aria-hidden className="relative h-[5.25rem] w-32 shrink-0 self-end max-sm:hidden">
        <div className="absolute inset-x-0 bottom-0 h-[4.5rem] rounded-t-md border border-b-0 border-line bg-card" />
        <div className="absolute right-2 bottom-0 flex h-[5.25rem] w-[4.5rem] flex-col gap-1.5 rounded-t-md border border-b-0 border-line bg-card p-2 shadow-sm">
          {LINES.map((w) => (
            <div key={w} className="flex items-center gap-1.5">
              <span className="size-3 shrink-0 rounded-sm bg-muted" />
              <span className={`h-1 rounded-full bg-muted ${w}`} />
            </div>
          ))}
        </div>
      </div>
      <div className="flex flex-col gap-0.5 py-6 max-sm:py-0">
        <p className="text-body-strong text-ink-strong">{title}</p>
        <p className="text-body text-muted-foreground">{body}</p>
      </div>
    </div>
  )
}
