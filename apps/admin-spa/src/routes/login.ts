import { signInOptionsQuery } from '@spa/lib/entry-queries'
import { fetchSession } from '@spa/lib/session'
import LoginPage from '@spa/pages/login-page'
import { createFileRoute, redirect } from '@tanstack/react-router'
import { safeNext } from '@/lib/routes'

export const Route = createFileRoute('/login')({
  validateSearch: (s: Record<string, unknown>) => ({
    next: typeof s.next === 'string' ? s.next : undefined,
    error: typeof s.error === 'string' ? s.error : undefined,
  }),
  // Already signed in: straight on, like the Next login page.
  beforeLoad: async ({ search }) => {
    if (await fetchSession().catch(() => null))
      throw redirect({ href: safeNext(search.next) ?? '/' })
  },
  // Google and the app-store reviewer switches; without them the email code still works.
  loader: ({ context }) =>
    context.queryClient
      .ensureQueryData(signInOptionsQuery())
      .catch(() => ({ google: false, reviewerHash: null })),
  head: () => ({ meta: [{ title: 'Log in' }] }),
  component: LoginPage,
})
