type Module = 'rewards' | 'upsells' | 'discountCode' | 'savings' | 'trust' | 'announcement'

type ModuleCardProps = {
  module: Module
  title: string
  body: string
  selected: boolean
  onToggle: () => void
}

/**
 * One part of the drawer in the setup wizard: a small drawing of it in neutral greys (the store's colours come from its theme), its
 * name and one line, selected with a dark border (on) or plain (off).
 */
export default function ModuleCard({ module, title, body, selected, onToggle }: ModuleCardProps) {
  // Render logic
  return (
    <button
      type="button"
      aria-pressed={selected}
      onClick={onToggle}
      className={`flex flex-col gap-3 rounded-lg border p-3 text-left transition-[border-color,box-shadow] ${
        selected
          ? 'border-foreground ring-1 ring-foreground'
          : 'border-line opacity-70 hover:opacity-100'
      }`}
    >
      <span className="flex h-20 w-full flex-col justify-center gap-1.5 rounded-md bg-muted/60 px-4">
        {module === 'rewards' ? (
          <span className="h-1.5 w-full rounded-full bg-muted-foreground/20">
            <span className="block h-full w-2/3 rounded-full bg-foreground/80" />
          </span>
        ) : null}
        {module === 'upsells' ? (
          <span className="flex items-center gap-2">
            <span className="size-8 rounded bg-muted-foreground/25" />
            <span className="h-1.5 flex-1 rounded-full bg-muted-foreground/40" />
            <span className="h-5 w-10 rounded bg-foreground/80" />
          </span>
        ) : null}
        {module === 'discountCode' ? (
          <span className="flex gap-2">
            <span className="h-6 flex-1 rounded border border-muted-foreground/30 bg-background" />
            <span className="h-6 w-12 rounded bg-foreground/80" />
          </span>
        ) : null}
        {module === 'savings' ? (
          <span className="h-1.5 w-1/2 self-end rounded-full bg-success/70" />
        ) : null}
        {module === 'trust' ? (
          <span className="h-1.5 w-2/3 self-center rounded-full bg-muted-foreground/40" />
        ) : null}
        {module === 'announcement' ? (
          <span className="h-6 w-full rounded bg-muted-foreground/20" />
        ) : null}
      </span>
      <span className="flex flex-col gap-0.5">
        <span className="text-body-strong">{title}</span>
        <span className="text-caption text-muted-foreground">{body}</span>
      </span>
    </button>
  )
}
