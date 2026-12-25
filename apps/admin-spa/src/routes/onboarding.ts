import { onboardingStartQuery } from '@spa/lib/entry-queries'
import { fetchSession } from '@spa/lib/session'
import OnboardingPage from '@spa/pages/entry/onboarding-page'
import RouteError from '@spa/pages/route-error'
import { createFileRoute, redirect } from '@tanstack/react-router'
import { routes } from '@/lib/routes'

/** Create a store (or join the waitlist): signed in, no store needed. */
export const Route = createFileRoute('/onboarding')({
  beforeLoad: async () => {
    if (!(await fetchSession().catch(() => null))) throw redirect({ href: routes.login() })
  },
  loader: ({ context }) => context.queryClient.fetchQuery(onboardingStartQuery()),
  head: () => ({ meta: [{ title: 'Create your store' }] }),
  component: OnboardingPage,
  errorComponent: RouteError,
})
