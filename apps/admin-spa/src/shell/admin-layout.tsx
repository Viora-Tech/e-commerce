import { toFrameProps } from '@spa/lib/shell'
import { shellQuery } from '@spa/lib/shell-queries'
import { useSuspenseQuery } from '@tanstack/react-query'
import { Outlet, useLocation } from '@tanstack/react-router'
import SelectStore from '@/app/(admin)/select-store/select-store'
import AdminFrame from '@/components/admin-frame'
import RefreshNavCounts from '@/components/layout/refresh-nav-counts'
import RefreshOnFocus from '@/components/layout/refresh-on-focus'
import StorageScopeProvider from '@/components/layout/storage-scope-provider'
import WorkerUrlProvider from '@/components/layout/worker-url-provider'
import { PAGE_FILL_CHAIN } from '@/lib/page-fill'
import AccentStyle from './accent-style'

/** The worker's public address for pages that link to it (NEXT_PUBLIC_WORKER_URL in Next). */
const WORKER_URL = import.meta.env.VITE_WORKER_URL ?? ''

/**
 * The admin shell: the Next `(admin)/layout.tsx` plus `template.tsx`, in the browser. The
 * route's loader has already read the session, stores and `store.shell`, so this renders at
 * once; the page below fades in on every navigation (keyed by path, like a Next template).
 * Pages' loading shapes hold still for people who ask for reduced motion.
 */
export default function AdminLayout() {
  // Hooks
  const { data } = useSuspenseQuery(shellQuery())
  const pathname = useLocation({ select: (l) => l.pathname })

  // Render logic
  const { active, frame } = toFrameProps(data.session, data.stores, data.shell, data.storefrontUrl)
  return (
    <>
      <AccentStyle organizationId={active?.id ?? null} />
      {active ? <RefreshOnFocus /> : null}
      {active ? <RefreshNavCounts /> : null}
      <StorageScopeProvider storeId={active?.id ?? null} userId={data.session.user.id}>
        <AdminFrame {...frame}>
          {active ? (
            <WorkerUrlProvider url={WORKER_URL}>
              <div
                key={pathname}
                className={`min-h-full animate-in fade-in-0 slide-in-from-bottom-1 duration-150 ease-out motion-reduce:animate-none motion-reduce:[&_[data-slot=skeleton]]:animate-none ${PAGE_FILL_CHAIN}`}
              >
                <Outlet />
              </div>
            </WorkerUrlProvider>
          ) : (
            <SelectStore stores={frame.stores} autoSelect />
          )}
        </AdminFrame>
      </StorageScopeProvider>
    </>
  )
}
