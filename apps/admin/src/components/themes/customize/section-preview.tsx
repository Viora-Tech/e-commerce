import { cn } from '@commerce/ui/lib/utils'
import type { ReactNode } from 'react'
import { SECTION_ICONS } from '@/lib/customize-puck'
import SectionIcon from './section-icon'

type SectionPreviewProps = {
  type: string
  /** An imported section's file name, for its glyph. */
  handle?: string | undefined
  className?: string
}

const bar = 'rounded-full bg-muted-foreground/30'

/** A static schematic mockup of a section's layout, keyed by its glyph. */
const SHAPES: Record<string, () => ReactNode> = {
  image: () => (
    <div className="flex size-full flex-col items-center justify-center gap-2 bg-muted p-4">
      <div className={cn(bar, 'h-2 w-2/3')} />
      <div className={cn(bar, 'h-1.5 w-1/2')} />
      <div className="mt-1 h-3 w-1/3 rounded-full border border-muted-foreground/40" />
    </div>
  ),
  megaphone: () => (
    <div className="flex size-full flex-col items-center justify-center gap-1.5 bg-muted p-4">
      <div className={cn(bar, 'h-2 w-3/4')} />
    </div>
  ),
  text: () => (
    <div className="flex size-full flex-col justify-center gap-1.5 bg-muted p-5">
      <div className={cn(bar, 'h-1.5 w-full')} />
      <div className={cn(bar, 'h-1.5 w-5/6')} />
      <div className={cn(bar, 'h-1.5 w-2/3')} />
    </div>
  ),
  columns: () => (
    <div className="flex size-full items-center justify-center gap-2 bg-muted p-4">
      {[0, 1, 2].map((i) => (
        <div key={i} className="flex flex-1 flex-col items-center gap-1.5">
          <div className="size-3 rounded-full border border-muted-foreground/40" />
          <div className={cn(bar, 'h-1.5 w-full')} />
          <div className={cn(bar, 'h-1.5 w-2/3')} />
        </div>
      ))}
    </div>
  ),
  quote: () => (
    <div className="flex size-full flex-col items-center justify-center gap-2 bg-muted p-5">
      <div className={cn(bar, 'h-1.5 w-4/5')} />
      <div className={cn(bar, 'h-1.5 w-3/5')} />
      <div className="mt-1 size-2.5 rounded-full bg-muted-foreground/40" />
    </div>
  ),
  list: () => (
    <div className="flex size-full flex-col justify-center gap-2 bg-muted p-5">
      {[0, 1, 2].map((i) => (
        <div key={i} className="flex items-center justify-between border-b border-border pb-1.5">
          <div className={cn(bar, 'h-1.5 w-2/3')} />
          <div className="size-1.5 rounded-full bg-muted-foreground/40" />
        </div>
      ))}
    </div>
  ),
  shapes: () => (
    <div className="flex size-full items-center justify-center gap-2 bg-muted p-4">
      {[0, 1, 2, 3].map((i) => (
        <div key={i} className="h-4 w-6 rounded border border-muted-foreground/40" />
      ))}
    </div>
  ),
  grid: () => (
    <div className="grid size-full grid-cols-2 gap-1.5 bg-muted p-3">
      {[0, 1, 2, 3].map((i) => (
        <div key={i} className="rounded border border-muted-foreground/40 bg-background/60" />
      ))}
    </div>
  ),
  package: () => (
    <div className="flex size-full items-center gap-2 bg-muted p-3">
      <div className="h-full w-1/2 rounded border border-muted-foreground/40 bg-background/60" />
      <div className="flex flex-1 flex-col gap-1.5">
        <div className={cn(bar, 'h-1.5 w-full')} />
        <div className={cn(bar, 'h-1.5 w-2/3')} />
        <div className="mt-1 h-2.5 w-1/2 rounded-full border border-muted-foreground/40" />
      </div>
    </div>
  ),
  folder: () => (
    <div className="grid size-full grid-cols-3 gap-1.5 bg-muted p-3">
      {[0, 1, 2].map((i) => (
        <div key={i} className="rounded border border-muted-foreground/40 bg-background/60" />
      ))}
    </div>
  ),
  video: () => (
    <div className="flex size-full items-center justify-center bg-muted p-4">
      <div className="flex size-8 items-center justify-center rounded-full border border-muted-foreground/40">
        <div className="ml-0.5 size-0 border-y-[5px] border-l-[8px] border-y-transparent border-l-muted-foreground/60" />
      </div>
    </div>
  ),
  news: () => (
    <div className="flex size-full items-center justify-center gap-2 bg-muted p-3">
      {[0, 1, 2].map((i) => (
        <div key={i} className="flex flex-1 flex-col gap-1">
          <div className="h-6 w-full rounded border border-muted-foreground/40 bg-background/60" />
          <div className={cn(bar, 'h-1.5 w-full')} />
        </div>
      ))}
    </div>
  ),
  send: () => (
    <div className="flex size-full flex-col items-center justify-center gap-2 bg-muted p-5">
      <div className={cn(bar, 'h-1.5 w-2/3')} />
      <div className="flex w-4/5 items-center gap-1.5">
        <div className="h-3 flex-1 rounded-full border border-muted-foreground/40" />
        <div className="h-3 w-6 rounded-full bg-muted-foreground/40" />
      </div>
    </div>
  ),
}

/**
 * The stand-in for a type with no mockup (the layout and element blocks, app blocks, imported
 * sections, sections that need a store to draw): a neutral page sketch with the type's own glyph
 * on its kind's tile, never a bare file icon.
 */
function Sketch({ type, handle }: { type: string; handle?: string | undefined }) {
  // Render logic
  return (
    <div className="flex size-full flex-col justify-center gap-2 bg-muted p-[8%]">
      <div className="flex items-center gap-2">
        <SectionIcon
          type={type}
          handle={handle}
          tile="md"
          className="size-9 rounded-xl [&>svg]:size-[1.125rem]"
        />
        <div className="flex flex-1 flex-col gap-1.5">
          <div className={cn(bar, 'h-2 w-1/2')} />
          <div className={cn(bar, 'h-1.5 w-1/3')} />
        </div>
      </div>
      <div className="grid flex-1 grid-cols-3 gap-1.5">
        {[0, 1, 2].map((i) => (
          <div key={i} className="rounded-md border border-muted-foreground/25 bg-background/60" />
        ))}
      </div>
      <div className={cn(bar, 'h-1.5 w-2/3')} />
    </div>
  )
}

/**
 * A small static layout mockup for a section type, where it has no picture from
 * `bun run section-previews`. A type with no mockup shows `Sketch`.
 */
export default function SectionPreview({ type, handle, className }: SectionPreviewProps) {
  // Render logic
  const key = handle ? null : SECTION_ICONS[type]
  const render = key ? SHAPES[key] : null
  const shape = render ? render() : <Sketch type={type} handle={handle} />
  return (
    <div className={cn('overflow-hidden rounded-md border border-border', className)}>{shape}</div>
  )
}
