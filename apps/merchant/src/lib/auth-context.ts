import { createContext } from 'react'
import type { Tokens } from './token-store'

export type AuthStatus = 'loading' | 'signedOut' | 'signedIn'

export type AuthState = {
  status: AuthStatus
  /** Saves the pair from verifyOtp and opens the app. */
  signIn: (tokens: Tokens) => Promise<void>
  /** Ends the session on the server (best effort) and forgets the tokens. */
  signOut: () => Promise<void>
}

export const AuthContext = createContext<AuthState | null>(null)
