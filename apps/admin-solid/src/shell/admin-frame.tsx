import { useQuery } from '@tanstack/solid-query'
import { Outlet, useRouterState } from '@tanstack/solid-router'
import { createSignal, Show } from 'solid-js'
import { navigationContent } from '@/data/navigation'
import { SIDEBAR_WIDTH, SIDEBAR_WIDTH_ICON } from '@/lib/sidebar-motion'
import { useCopy } from '~/lib/copy'
import { memberQuery, originQuery, sessionQuery, shellQuery, storesQuery } from '~/lib/shell-data'
import AdminSidebar from './admin-sidebar'
import TopBar from './top-bar'

/**
 * The shell (Figma Home frame), as apps/admin components/admin-frame.tsx: the sidebar and the
 * top bar on the shell colour, the content panel a rounded inset that scrolls on its own. The
 * frame's reads start together and each part draws as soon as its own answer is in.
 */
export default function AdminFrame() {
  const copy = useCopy(navigationContent)
  const pathname = useRouterState({ select: (s) => s.location.pathname })
  const session = useQuery(() => sessionQuery())
  const stores = useQuery(() => storesQuery())
  const shell = useQuery(() => shellQuery())
  const member = useQuery(() => memberQuery())
  const origin = useQuery(() => originQuery())
  const [collapsed, setCollapsed] = createSignal(localStorage.getItem('sidebar:collapsed') === '1')

  const user = () => {
    const u = session.data?.user
    return { name: u?.name ?? '', email: u?.email ?? '', image: u?.image ?? null }
  }
  const role = () => {
    const m = member.data as { isOwner: boolean; roleName: string } | undefined
    return m ? (m.isOwner ? copy.storeRole.owner : m.roleName) : null
  }
  /* While the role loads every row shows (as the Next admin), then only what it may open. */
  const can = (permission: string | undefined) => {
    const m = member.data as { isOwner: boolean; permissions: string[] } | undefined
    return !permission || !m || m.isOwner || m.permissions.includes(permission)
  }
  const toggle = () => {
    const next = !collapsed()
    setCollapsed(next)
    localStorage.setItem('sidebar:collapsed', next ? '1' : '0')
  }

  return (
    <div
      data-slot="sidebar-wrapper"
      class="group/sidebar-wrapper flex h-svh w-full overflow-hidden [--sidebar-ms:320ms] motion-reduce:[--sidebar-ms:0ms]"
      style={{ '--sidebar-width': SIDEBAR_WIDTH, '--sidebar-width-icon': SIDEBAR_WIDTH_ICON }}
    >
      <div
        class="group peer hidden text-sidebar-foreground md:block"
        data-state={collapsed() ? 'collapsed' : 'expanded'}
        data-collapsible={collapsed() ? 'icon' : ''}
        data-side="left"
        data-slot="sidebar"
      >
        <div
          data-slot="sidebar-gap"
          class="relative w-(--sidebar-width) bg-transparent transition-[width] duration-(--sidebar-ms) ease-drawer group-data-[collapsible=icon]:w-(--sidebar-width-icon)"
        />
        <div
          data-slot="sidebar-container"
          class="fixed inset-y-0 left-0 z-10 hidden h-svh w-(--sidebar-width) transition-[width] duration-(--sidebar-ms) ease-drawer group-data-[collapsible=icon]:w-(--sidebar-width-icon) md:flex"
        >
          <AdminSidebar
            pathname={pathname()}
            stores={stores.data ?? []}
            activeStoreId={session.data?.session.activeOrganizationId ?? null}
            shell={shell.data}
            role={role()}
            can={can}
            storefrontUrl={origin.data ?? ''}
            user={user()}
          />
        </div>
      </div>
      <div data-slot="sidebar-inset" class="relative flex min-h-0 w-full min-w-0 flex-1 flex-col overflow-hidden bg-sidebar">
        <TopBar user={user()} storefrontUrl={origin.data ?? ''} onToggleSidebar={toggle} />
        <main
          id="main"
          class="group/main no-scrollbar min-h-0 min-w-0 flex-1 overflow-y-auto bg-background max-md:pb-20 md:rounded-tl-lg md:rounded-tr-lg md:rounded-bl-lg md:border-t md:border-l md:border-panel-border md:has-[[data-page-fill]]:flex md:has-[[data-page-fill]]:flex-col"
        >
          <Show when={session.data}>
            <Outlet />
          </Show>
        </main>
      </div>
    </div>
  )
}
