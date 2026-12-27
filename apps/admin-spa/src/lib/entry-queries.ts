/**
 * Reads for the pages outside the admin shell and the dev email previews: the API procedures
 * that stand in for what the Next server pages read from the env and the database
 * (`signInPage.options`, `onboarding.start`, `oauthConsent.request`, `devEmails.*`).
 */
import type { AuthorizeParams } from '@commerce/api'
import { api } from '@/lib/api-client'

/** The query keys an MCP client opens `/oauth/authorize` with; others are dropped. */
export const AUTHORIZE_KEYS = [
  'response_type',
  'client_id',
  'redirect_uri',
  'code_challenge',
  'code_challenge_method',
  'state',
  'resource',
  'scope',
] as const

export function authorizeParams(search: Record<string, unknown>): AuthorizeParams {
  const params: AuthorizeParams = {}
  for (const key of AUTHORIZE_KEYS) {
    const v = search[key]
    if (typeof v === 'string') params[key] = v
  }
  return params
}

export const signInOptionsQuery = () => ({
  queryKey: ['sign-in-page', 'options'] as const,
  queryFn: () => api.signInPage.options(),
  staleTime: 5 * 60_000,
})

export const onboardingStartQuery = () => ({
  queryKey: ['onboarding', 'start'] as const,
  queryFn: () => api.onboarding.start(),
  staleTime: 0,
})

export const consentRequestQuery = (params: AuthorizeParams) => ({
  queryKey: ['oauth-consent', params] as const,
  queryFn: () => api.oauthConsent.request(params),
  staleTime: 0,
})

export const devEmailsQuery = () => ({
  queryKey: ['dev-emails'] as const,
  queryFn: () => api.devEmails.list(),
})

export const devEmailQuery = (template: string) => ({
  queryKey: ['dev-emails', template] as const,
  queryFn: () => api.devEmails.render({ template }),
})
