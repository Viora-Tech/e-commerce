import { useLoaderData, useSearch } from '@tanstack/react-router'
import LoginScreen from '@/components/auth/login-screen'
import { safeNext } from '@/lib/routes'

/**
 * Sign in: the Next admin's LoginScreen, unchanged, posting to the same Better Auth routes.
 * Google and the reviewer sign-in come from `signInPage.options` (the Next page reads the env).
 */
export default function LoginPage() {
  // Hooks
  const { next, error } = useSearch({ from: '/login' })
  const { google, reviewerHash } = useLoaderData({ from: '/login' })

  // Render logic
  return (
    <LoginScreen
      google={google}
      googleError={error ?? null}
      reviewerHash={reviewerHash}
      next={safeNext(next) ?? null}
    />
  )
}
