import { loadEnv } from '@commerce/config'
import {
  BusinessProfileSchema,
  checkRateLimit,
  checkSignupGate,
  checkSlugAvailability,
  clientIp,
  consumeSignupInvite,
  createMemoryRateLimitStore,
  createStore,
  isPlatformStaffEmail,
  joinSignupWaitlist,
  OnboardingError,
  type RateLimitRule,
  rateLimitKey,
  releaseSignupInvite,
  retryAfterSeconds,
  unfinishedStore,
  userOwnsAStore,
  WaitlistEntrySchema,
} from '@commerce/core'
import { SHOPIFY_IMPORT_ID } from '@commerce/plugin-shopify-import/client'
import { ORPCError } from '@orpc/server'
import { z } from 'zod'
import { protectedProcedure } from '../procedures'

const env = () => loadEnv(process.env)

/** Same in-process fallback as `store.ts`: the deployed admin wires a Redis-backed store. */
const fallbackRateLimit = createMemoryRateLimitStore()

/** Joining the waitlist is a one-off; a handful of tries an hour covers typos. */
const WAITLIST_RULE: RateLimitRule = { limit: 5, windowMs: 60 * 60_000 }

const CODE = {
  SLUG_INVALID: 'BAD_REQUEST',
  SLUG_RESERVED: 'BAD_REQUEST',
  SLUG_TAKEN: 'BAD_REQUEST',
} as const

/** Creating your own store, once signed in. See `packages/core/src/onboarding`. */
export const onboardingRouter = {
  /**
   * What the onboarding page opens with (the browser-only admin reads this instead of the
   * database): whether this person may create a store, the platform's store domain, and the
   * unfinished store to resume in the active organization. Same decision as the Next page.
   */
  start: protectedProcedure.handler(async ({ context }) => {
    const { user, activeOrganizationId } = context.session
    const decision = await checkSignupGate(context.db, {
      email: user.email,
      mode: env().MERCHANT_SIGNUP_MODE,
      ownsAStoreAlready: await userOwnsAStore(context.db, user.id),
    })
    const resume =
      decision.allowed && activeOrganizationId
        ? await unfinishedStore(context.db, activeOrganizationId, user.id)
        : null
    return {
      allowed: decision.allowed,
      platformDomain: env().PLATFORM_STORE_DOMAIN,
      name: user.name,
      email: user.email,
      resume,
    }
  }),

  /** Live check while typing the store address. */
  slugAvailability: protectedProcedure
    .input(z.object({ slug: z.string().trim().toLowerCase().min(1).max(60) }))
    .handler(({ context, input }) => checkSlugAvailability(context.db, input.slug)),

  create: protectedProcedure
    .input(
      z.object({
        name: z.string().trim().min(1).max(120),
        slug: z.string().trim().toLowerCase().min(1).max(60),
        /** Answers from the guided flow; optional so older clients still work. */
        profile: BusinessProfileSchema.optional(),
      }),
    )
    .handler(async ({ context, input }) => {
      const ownsAStoreAlready = await userOwnsAStore(context.db, context.session.user.id)
      const decision = await checkSignupGate(context.db, {
        email: context.session.user.email,
        mode: env().MERCHANT_SIGNUP_MODE,
        ownsAStoreAlready,
      })
      if (!decision.allowed) {
        throw new ORPCError('FORBIDDEN', { message: 'Signups are invite-only for now' })
      }
      const invite = decision.invite
      if (invite && !(await consumeSignupInvite(context.db, invite.id))) {
        throw new ORPCError('FORBIDDEN', { message: 'Signups are invite-only for now' })
      }

      try {
        const result = await createStore({
          db: context.db,
          ownerUserId: context.session.user.id,
          name: input.name,
          slug: input.slug,
          platformDomain: env().PLATFORM_STORE_DOMAIN,
          // Always ask: the worker owns the Dokploy keys, and its route job does nothing without them.
          requestPlatformRoute: true,
          addLocalhostDomain: process.env.NODE_ENV !== 'production',
          profile: input.profile,
          installApps: input.profile?.sellsOn === 'shopify' ? [SHOPIFY_IMPORT_ID] : [],
          // A Koomerce staff test store never takes one of the 20 founding places.
          platformStaff: isPlatformStaffEmail(
            context.session.user.email,
            context.platformStaff ?? env().PLATFORM_ADMIN_EMAILS,
          ),
          createOrganization: async ({ name, slug }) => {
            const org = await context.auth.api.createOrganization({
              headers: context.headers,
              body: { name, slug },
            })
            if (!org) throw new Error('createOrganization returned nothing')
            return { organizationId: org.id }
          },
        })
        await context.auth.api.setActiveOrganization({
          headers: context.headers,
          body: { organizationId: result.organizationId },
        })
        // Moving from Shopify: land on the importer (installed above) instead of Home.
        const nextPath = input.profile?.sellsOn === 'shopify' ? `/apps/${SHOPIFY_IMPORT_ID}` : '/'
        return { ...result, nextPath }
      } catch (err) {
        if (invite) await releaseSignupInvite(context.db, invite.id)
        if (err instanceof OnboardingError) {
          throw new ORPCError(CODE[err.code], { message: err.message, data: { code: err.code } })
        }
        throw err
      }
    }),

  /**
   * Invite mode: leave your details so the platform can invite you later.
   * Rate-limited per person and per IP so the form can't be used to flood the list.
   */
  joinWaitlist: protectedProcedure
    .input(WaitlistEntrySchema)
    .handler(async ({ context, input }) => {
      const limiter = context.rateLimit ?? fallbackRateLimit
      for (const key of [context.session.user.id, clientIp(context.headers)]) {
        const limit = await checkRateLimit(
          limiter,
          rateLimitKey('signup-waitlist', key),
          WAITLIST_RULE,
        )
        if (!limit.ok) {
          throw new ORPCError('TOO_MANY_REQUESTS', {
            message: `Too many tries. Try again in about ${Math.ceil(retryAfterSeconds(limit) / 60)} minute(s).`,
          })
        }
      }
      // The signed-in email, never a typed one: otherwise anyone could rewrite someone
      // else's entry (phone, what they sell) or fill the list with other people's emails.
      await joinSignupWaitlist(
        context.db,
        { ...input, email: context.session.user.email },
        { userId: context.session.user.id },
      )
      return { ok: true as const }
    }),
}
