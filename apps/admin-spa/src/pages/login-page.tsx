import { useSearch } from '@tanstack/react-router'
import LoginScreen from '@/components/auth/login-screen'
import { safeNext } from '@/lib/routes'

/**
 * Sign in: the Next admin's LoginScreen, unchanged, posting to the same Better Auth routes.
 * Google and the app-store reviewer sign-in depend on server env, so they stay in the Next
 * admin until the API tells the SPA about them.
 */
export default function LoginPage() {
  // Hooks
  const { next, error } = useSearch({ from: '/login' })

  // Render logic
  return (
    <LoginScreen
      google={false}
      googleError={error ?? null}
      reviewerHash={null}
      next={safeNext(next) ?? null}
    />
  )
}
