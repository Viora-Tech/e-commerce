/**
 * `@/app/oauth/authorize/actions` for the SPA: the consent page's Allow / Deny server action,
 * sent to `oauthConsent.decide` instead (same checks, same answer).
 */
import type { AuthorizeParams } from '@commerce/api'
import { api } from '@/lib/api-client'

type Decision = { params: AuthorizeParams; slug: string; scopes: unknown; allow: boolean }

export async function decideConsent(
  input: Decision,
): Promise<{ ok: true; redirect: string } | { ok: false }> {
  return api.oauthConsent.decide(input).catch(() => ({ ok: false }) as const)
}
