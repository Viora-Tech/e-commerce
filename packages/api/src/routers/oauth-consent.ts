import { loadEnv } from '@commerce/config'
import { ApiScopesSchema, DEFAULT_CLIENT_SCOPES } from '@commerce/core/api-access'
import { z } from 'zod'
import { checkAuthorize, consentStore, decideAuthorize } from '../mcp/oauth'
import { protectedProcedure } from '../procedures'

const param = z.string().max(2000).optional()

/** The query an MCP client opens `/oauth/authorize` with. */
const authorizeInput = z.object({
  response_type: param,
  client_id: param,
  redirect_uri: param,
  code_challenge: param,
  code_challenge_method: param,
  state: param,
  resource: param,
  scope: param,
})

/**
 * The OAuth consent page's first read, for the browser-only admin: the same checks as the Next
 * `/oauth/authorize` page (registered app, redirect address, store), returned as a state the
 * page draws, and Allow / Deny (`decide`, the Next page's server action). Neither returns a
 * code or token: `decide` answers with the client's return address only.
 */
export const oauthConsentRouter = {
  request: protectedProcedure.input(authorizeInput).handler(async ({ context, input }) => {
    const origin = loadEnv(process.env).ADMIN_URL.replace(/\/$/, '')
    const check = await checkAuthorize(context.db, origin, input)
    if (!check.ok) {
      return check.redirect
        ? ({ state: 'redirect', to: check.redirect } as const)
        : ({ state: 'invalid' } as const)
    }
    const r = check.request
    const { user, activeOrganizationId } = context.session
    const store = await consentStore(
      context.db,
      { slug: r.slug, organizationId: activeOrganizationId },
      user.id,
    )
    if (!store) return { state: 'no-store' } as const
    return {
      state: 'ask',
      client: r.client.name,
      store,
      email: user.email,
      member: user.name,
      initialScopes: Object.keys(r.requested).length ? r.requested : DEFAULT_CLIENT_SCOPES,
    } as const
  }),

  /** Allow or Deny: everything checked again, the answer is where to send the browser. */
  decide: protectedProcedure
    .input(
      z.object({
        params: authorizeInput,
        slug: z.string().max(100),
        scopes: z.unknown(),
        allow: z.boolean(),
      }),
    )
    .handler(async ({ context, input }) => {
      const scopes = ApiScopesSchema.safeParse(input.scopes)
      if (input.allow && !scopes.success) return { ok: false } as const
      const origin = loadEnv(process.env).ADMIN_URL.replace(/\/$/, '')
      try {
        const redirect = await decideAuthorize(context.db, origin, {
          params: input.params,
          userId: context.session.user.id,
          slug: input.slug,
          scopes: scopes.success ? scopes.data : {},
          allow: input.allow,
        })
        return { ok: true, redirect } as const
      } catch {
        return { ok: false } as const
      }
    }),
}
