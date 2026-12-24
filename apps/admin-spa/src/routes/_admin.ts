import { SignedOut, shellQuery } from '@spa/lib/shell-queries'
import RouteError from '@spa/pages/route-error'
import ShellPending from '@spa/pages/shell-pending'
import AdminLayout from '@spa/shell/admin-layout'
import { createFileRoute, redirect } from '@tanstack/react-router'
import { routes } from '@/lib/routes'

/** Every admin page: signed in, with the shell's data read before the first paint. */
export const Route = createFileRoute('/_admin')({
  beforeLoad: async ({ context, location }) => {
    try {
      await context.queryClient.ensureQueryData(shellQuery())
    } catch (err) {
      if (!(err instanceof SignedOut)) throw err
      const asked = location.href
      throw redirect({ href: routes.login(asked && asked !== '/' ? asked : undefined) })
    }
  },
  component: AdminLayout,
  pendingComponent: ShellPending,
  errorComponent: RouteError,
})
