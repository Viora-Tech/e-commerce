import * as SecureStore from 'expo-secure-store'

/** The pair the token login hands out (docs/handoff/changes/2026-12-18-mobile-token-login.md). */
export type Tokens = { accessToken: string; refreshToken: string }

const ACCESS_KEY = 'koomerce.accessToken'
const REFRESH_KEY = 'koomerce.refreshToken'
const EMAIL_KEY = 'koomerce.email'

/* Read once from the keychain, then served from memory: every API call needs the header. */
let cached: Tokens | null = null
const listeners = new Set<(tokens: Tokens | null) => void>()

function emit() {
  for (const listener of listeners) listener(cached)
}

/** The saved tokens, from the keychain on first call. */
export async function loadTokens(): Promise<Tokens | null> {
  if (cached) return cached
  const [accessToken, refreshToken] = await Promise.all([
    SecureStore.getItemAsync(ACCESS_KEY),
    SecureStore.getItemAsync(REFRESH_KEY),
  ])
  cached = accessToken && refreshToken ? { accessToken, refreshToken } : null
  return cached
}

export function currentTokens(): Tokens | null {
  return cached
}

export async function saveTokens(tokens: Tokens): Promise<void> {
  cached = tokens
  await Promise.all([
    SecureStore.setItemAsync(ACCESS_KEY, tokens.accessToken),
    SecureStore.setItemAsync(REFRESH_KEY, tokens.refreshToken),
  ])
  emit()
}

export async function clearTokens(): Promise<void> {
  cached = null
  await Promise.all([
    SecureStore.deleteItemAsync(ACCESS_KEY),
    SecureStore.deleteItemAsync(REFRESH_KEY),
  ])
  emit()
}

/** Called when tokens are saved or cleared (a failed refresh signs the member out). */
export function onTokensChange(listener: (tokens: Tokens | null) => void): () => void {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

/** The last email used to sign in, so the field is filled next time. */
export async function lastEmail(): Promise<string | null> {
  return SecureStore.getItemAsync(EMAIL_KEY)
}

export async function rememberEmail(email: string): Promise<void> {
  await SecureStore.setItemAsync(EMAIL_KEY, email)
}
