import { platformActorQuery } from '@spa/lib/platform-queries'
import { useSuspenseQuery } from '@tanstack/react-query'
import { Outlet } from '@tanstack/react-router'
import PlatformFrame from '@/components/platform/platform-frame'

/** The staff console's frame around its pages, as the Next `(platform)/layout.tsx` draws it. */
export default function PlatformLayout() {
  // Hooks
  const { data: actor } = useSuspenseQuery(platformActorQuery())

  // Render logic
  return (
    <PlatformFrame email={actor.email}>
      <Outlet />
    </PlatformFrame>
  )
}
