import { Skeleton } from '@commerce/ui/shadcn/skeleton'

/**
 * While the session and shell are read on the first load (the Next admin renders these on the
 * server, so it has no such moment): the shell's sidebar and content panel as quiet shapes.
 */
export default function ShellPending() {
  // Render logic
  return (
    <div className="flex min-h-svh gap-2 bg-sidebar p-2">
      <div className="hidden w-60 shrink-0 flex-col gap-3 p-2 md:flex">
        <Skeleton className="h-9 w-full" />
        <Skeleton className="h-7 w-3/4" />
        <Skeleton className="h-7 w-2/3" />
        <Skeleton className="h-7 w-3/4" />
      </div>
      <div className="flex-1 rounded-xl border bg-background" />
    </div>
  )
}
