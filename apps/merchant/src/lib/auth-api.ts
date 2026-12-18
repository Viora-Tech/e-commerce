/**
 * The merchant app's sign-in calls: email -> 6-digit code -> an access + refresh token pair.
 * They are oRPC procedures on the admin's `/api/rpc` under `mobileAuth`
 * (packages/api/src/routers/mobile-auth.ts, handoff 2026-12-18-mobile-token-login.md).
 * The three calls here go out without a token, on their own client, so a refresh never loops
 * through the 401 interceptor in api.ts. Stores, switch store and sign out need the token and
 * go through `api.mobileAuth` like every other admin call.
 */
import { type ApiClient, createApiClient } from '@commerce/api/client'
import { Platform } from 'react-native'
import { apiOrigin, RPC_PATH } from './config'
import type { Tokens } from './token-store'

/** One row of `mobileAuth.stores`: a store the signed-in person belongs to. */
export type MemberStore = Awaited<ReturnType<ApiClient['mobileAuth']['stores']>>['stores'][number]

export type SignedIn = {
  tokens: Tokens
  /** Set when the member has exactly one store; null means "pick a store" comes next. */
  activeOrganizationId: string | null
}

export type AuthApi = {
  requestOtp(email: string): Promise<void>
  verifyOtp(email: string, code: string): Promise<SignedIn>
  refresh(refreshToken: string): Promise<Tokens>
}

/* Built on first use: the origin comes from Expo's config, read after start-up. */
let publicClient: ApiClient | null = null

function client(): ApiClient {
  publicClient ??= createApiClient(`${apiOrigin()}${RPC_PATH}`)
  return publicClient
}

/** Shown in the member's list of signed-in devices on the web. */
const DEVICE_NAME = Platform.OS === 'ios' ? 'iPhone app' : 'Android app'

export const authApi: AuthApi = {
  async requestOtp(email) {
    await client().mobileAuth.requestCode({ email })
  },
  async verifyOtp(email, code) {
    const r = await client().mobileAuth.verifyCode({ email, otp: code, deviceName: DEVICE_NAME })
    return {
      tokens: { accessToken: r.accessToken, refreshToken: r.refreshToken },
      activeOrganizationId: r.activeOrganizationId,
    }
  },
  async refresh(refreshToken) {
    const r = await client().mobileAuth.refresh({ refreshToken })
    return { accessToken: r.accessToken, refreshToken: r.refreshToken }
  },
}

/** The server's own words for a refused call (wrong code, too many tries), else null. */
export function errorMessage(err: unknown): string | null {
  // An ORPCError carries a `code`; a dropped connection is a bare TypeError with none.
  const e = err as { message?: unknown; code?: unknown } | null
  return typeof e?.code === 'string' && typeof e.message === 'string' && e.message.length > 0
    ? e.message
    : null
}
