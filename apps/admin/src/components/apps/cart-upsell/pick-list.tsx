import { ChevronRight } from '@commerce/ui/icons'

type PickListProps = {
  items: { id: string; title: string; line: string }[]
  onPick: (id: string) => void
}

/** Upcart's picker list: one row per choice (bold title, grey line, chevron), divided. */
export default function PickList({ items, onPick }: PickListProps) {
  // Render logic
  return (
    <div className="flex flex-col divide-y divide-line overflow-hidden rounded-lg border border-line">
      {items.map((it) => (
        <button
          key={it.id}
          type="button"
          className="flex items-center gap-3 px-3 py-2.5 text-left hover:bg-muted/60 focus-visible:bg-muted/60 focus-visible:outline-none"
          onClick={() => onPick(it.id)}
        >
          <span className="flex min-w-0 flex-1 flex-col">
            <span className="text-body-strong">{it.title}</span>
            <span className="text-caption text-muted-foreground">{it.line}</span>
          </span>
          <ChevronRight aria-hidden className="size-4 text-muted-foreground" />
        </button>
      ))}
    </div>
  )
}
