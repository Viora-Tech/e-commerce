import { type ReactNode, useEffect, useState } from 'react'
import { api } from '@/lib/api'
import { clearAccents } from '@/lib/appearance-store'
import { AuthContext, type AuthStatus } from '@/lib/auth-context'
import { clearOutbox } from '@/lib/outbox'
import { queryClient } from '@/lib/query-client'
import { clearRecentSearches } from '@/lib/recent-searches'
import {
  clearTokens,
  currentTokens,
  loadTokens,
  onTokensChange,
  saveTokens,
  type Tokens,
} from '@/lib/token-store'

type AuthProviderProps = { children: ReactNode }

/** Holds whether someone is signed in; the tokens themselves stay in the keychain store. */
export default function AuthProvider({ children }: AuthProviderProps) {
  // Hooks
  const [status, setStatus] = useState<AuthStatus>('loading')

  useEffect(() => {
    let alive = true
    loadTokens().then((tokens) => {
      if (alive) setStatus(tokens ? 'signedIn' : 'signedOut')
    })
    // A failed refresh clears the tokens: back to sign-in, with nothing kept from the store.
    const stop = onTokensChange((tokens) => {
      if (tokens) return
      queryClient.clear()
      clearAccents().catch(() => undefined)
      clearRecentSearches().catch(() => undefined)
      clearOutbox()
      setStatus('signedOut')
    })
    return () => {
      alive = false
      stop()
    }
  }, [])

  // Event handlers
  const handleSignIn = async (tokens: Tokens) => {
    await saveTokens(tokens)
    setStatus('signedIn')
  }

  const handleSignOut = async () => {
    // Best effort: the phone forgets the tokens even when the server cannot be reached.
    if (currentTokens()) await api.mobileAuth.signOut().catch(() => undefined)
    await clearTokens()
  }

  // Render logic
  const value = { status, signIn: handleSignIn, signOut: handleSignOut }

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>
}
