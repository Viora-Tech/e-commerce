import { Skeleton } from '@commerce/ui/shadcn/skeleton'
import { useLocation } from '@tanstack/react-router'
import ShellPendingPage from './shell-pending-page'
import ShellPendingSidebar from './shell-pending-sidebar'

/* Every placeholder bar holds still for people who ask for reduced motion (the shared
   Skeleton pulses). */
const STILL = 'motion-reduce:[&_[data-slot=skeleton]]:animate-none'

/**
 * While the session and shell are read on the first load (the Next admin renders these on the
 * server, so it has no such moment): the admin frame as it will look, not grey bars. The real
 * sidebar menu from the static nav config (ShellPendingSidebar), the top bar's search box and
 * buttons as shapes, and in the content panel the outline of the page the address opens
 * (ShellPendingPage: a list's title and table, a record's cards, Home or a settings page).
 * Same boxes and colours as AdminFrame, so the loaded shell lands on top without a jump, in
 * light and dark alike.
 */
export default function ShellPending() {
  // Hooks
  const pathname = useLocation({ select: (l) => l.pathname })

  // Render logic
  return (
    <div className={`flex h-svh overflow-hidden bg-sidebar ${STILL}`} aria-busy="true">
      <ShellPendingSidebar pathname={pathname} />
      <div className="flex min-h-0 min-w-0 flex-1 flex-col">
        <div
          aria-hidden="true"
          className="flex h-14 shrink-0 items-center gap-2 px-3 md:pr-2 md:pl-1"
        >
          <Skeleton className="size-9 shrink-0 rounded-sm" />
          <Skeleton className="h-9 w-full max-w-80 rounded-sm" />
          <Skeleton className="h-9 w-20 shrink-0 rounded-sm max-sm:w-9" />
          <div className="ml-auto flex items-center gap-2">
            <Skeleton className="size-9 rounded-sm" />
            <Skeleton className="size-9 rounded-sm" />
            <Skeleton className="size-9 rounded-full" />
          </div>
        </div>
        <div className="no-scrollbar min-h-0 min-w-0 flex-1 overflow-hidden bg-background max-md:pb-20 md:rounded-tl-lg md:rounded-tr-lg md:rounded-bl-lg md:border-panel-border md:border-t md:border-l">
          <ShellPendingPage pathname={pathname} />
        </div>
      </div>
    </div>
  )
}
