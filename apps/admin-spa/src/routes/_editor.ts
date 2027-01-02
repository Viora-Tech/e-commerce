import { SignedOut, shellQuery } from '@spa/lib/shell-queries'
import RouteError from '@spa/pages/route-error'
import ShellPendingPlain from '@spa/pages/shell-pending-plain'
import EditorLayout from '@spa/shell/editor-layout'
import { createFileRoute, redirect } from '@tanstack/react-router'
import { routes } from '@/lib/routes'

/** Full-screen tools (theme editor, code editor, checkout editor): signed in, no admin shell. */
export const Route = createFileRoute('/_editor')({
  beforeLoad: async ({ context, location }) => {
    try {
      await context.queryClient.ensureQueryData(shellQuery())
    } catch (err) {
      if (!(err instanceof SignedOut)) throw err
      throw redirect({ href: routes.login(location.href) })
    }
  },
  component: EditorLayout,
  pendingComponent: ShellPendingPlain,
  errorComponent: RouteError,
})
