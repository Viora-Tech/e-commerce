import { Skeleton } from '@commerce/ui/shadcn/skeleton'

const STATS = ['visitors', 'sales', 'sessions', 'orders']

/**
 * Live view while it loads (`live-view.tsx`): the slim title bar, then the left column of cards
 * (four small figures, customer behavior, a list) beside the globe's space.
 */
export default function LiveSkeleton() {
  // Render logic
  return (
    <div
      aria-busy="true"
      className="flex h-[calc(100svh-3.5rem)] min-h-[34rem] w-full flex-col md:h-[calc(100svh-4rem)]"
    >
      <div className="px-3 pt-3 pb-2 md:px-5 md:pt-4">
        <Skeleton className="h-8 w-40 rounded-lg" />
      </div>
      <div className="flex w-full flex-col gap-3 px-3 md:px-5 lg:w-[29rem] lg:pr-3">
        <div className="grid grid-cols-2 gap-3">
          {STATS.map((id) => (
            <Skeleton key={id} className="h-[3.75rem] rounded-xl" />
          ))}
        </div>
        <Skeleton className="h-28 rounded-xl" />
        <Skeleton className="h-40 rounded-xl" />
      </div>
    </div>
  )
}
