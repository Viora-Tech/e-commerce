import { cn } from '@commerce/ui/lib/utils'

type FilterLayoutSketchProps = { layout: string }

/** Where the filters sit on the small page. */
const PLACE: Record<string, string> = {
  sidebar: 'inset-y-0 left-0 w-1/4',
  bar: 'inset-x-0 top-0 h-1.5',
  drawer: 'inset-y-0 right-0 w-1/3',
}

/** One Filters layout drawn small: the page in light grey, the filters in dark (frame 68). */
export default function FilterLayoutSketch({ layout }: FilterLayoutSketchProps) {
  return (
    <span className="relative h-8 w-12 overflow-hidden rounded-xs bg-foreground/6">
      <span className={cn('absolute bg-foreground/35', PLACE[layout])} />
    </span>
  )
}
