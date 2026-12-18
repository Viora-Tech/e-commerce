import { useContext } from 'react'
import { AuthContext, type AuthState } from '@/lib/auth-context'

/** The sign-in state; only valid under <AuthProvider>. */
export function useAuth(): AuthState {
  const value = useContext(AuthContext)
  if (!value) throw new Error('useAuth needs <AuthProvider>')
  return value
}
