/** SOURCE OF TRUTH: the Social posting router — WHAT: what the Meta popup needs, finishing the connect, listing and disconnecting accounts, a temporary "post now" for testing on real accounts from localhost, the automations (new product, weekly routine), approving a waiting post and the caption preview / WHY: the admin screens (built after the SS capture) and any test go through one checked path; tokens never leave the server */
import { loadEnv, settingsSecret } from '@commerce/config'
import { enqueueAppJob, META_GRAPH_VERSION, permissions, storefrontOriginFor } from '@commerce/core'
import type { StoreTx } from '@commerce/db'
import {
  AutomationInputSchema,
  approveSocialPost,
  CreateSocialPostSchema,
  createSocialPost,
  deleteSocialAutomation,
  disconnectSocialAccount,
  discoverSocialAccounts,
  getSocialPost,
  listSocialAccounts,
  listSocialAutomations,
  loadSocialState,
  MetaGraphError,
  SOCIAL_ID,
  SOCIAL_JOBS,
  SOCIAL_PERMISSIONS,
  SocialAutomationError,
  SocialConnectError,
  SocialConnectSchema,
  type SocialMessageCode,
  SocialPostError,
  saveSocialAccounts,
  saveSocialAutomation,
  socialMessage,
  socialMetaApp,
} from '@commerce/plugin-social/server'
import { ORPCError } from '@orpc/server'
import { z } from 'zod'
import { can, canDetached } from '../procedures'
import {
  previewSocialCaption,
  SocialCaptionPreviewSchema,
} from '../services/social-caption.service'

type Ctx = { tx: StoreTx; scope: { storeId: string } }

/** The settings, after checking the store installed the app. */
async function installed(context: Ctx) {
  const state = await loadSocialState(context.tx, context.scope.storeId)
  if (!state.installed) {
    throw new ORPCError('PRECONDITION_FAILED', { message: 'Install the Social posting app first' })
  }
  return state.settings
}

const refuse = (code: SocialMessageCode) =>
  new ORPCError('PRECONDITION_FAILED', { message: socialMessage(code), data: { code } })

const Id = z.object({ id: z.uuid() })

export const socialRouter = {
  /**
   * What the admin's `FB.login` needs (`config_id`, `response_type: 'code'`). `connect` is null
   * until the platform's Login for Business configuration exists (`META_SOCIAL_CONFIG_ID`).
   */
  connectInfo: can(permissions.MARKETING_READ).handler(async ({ context }) => {
    await installed(context)
    const app = socialMetaApp(process.env)
    return {
      connect:
        app?.configId != null
          ? { appId: app.appId, configId: app.configId, version: META_GRAPH_VERSION }
          : null,
      permissions: SOCIAL_PERMISSIONS,
    }
  }),

  /** The popup finished: swap the 30-second code, find the Pages and Instagram accounts, save them. */
  connect: can(permissions.MARKETING_WRITE)
    .input(SocialConnectSchema)
    .handler(async ({ context, input }) => {
      await installed(context)
      const app = socialMetaApp(process.env)
      if (!app?.configId) throw refuse('not_configured')
      try {
        const found = await discoverSocialAccounts(fetch, app, input.code)
        await saveSocialAccounts(context.tx, context.scope.storeId, found, {
          settingsSecret: settingsSecret(),
          connectedBy: context.session.user.id,
        })
        return {
          accounts: await listSocialAccounts(context.tx),
          notes: found.notes.map((n) => ({ ...n, message: socialMessage(n.code) })),
        }
      } catch (err) {
        if (err instanceof SocialConnectError) throw refuse(err.code)
        if (err instanceof MetaGraphError) {
          throw new ORPCError('BAD_REQUEST', { message: err.message })
        }
        throw err
      }
    }),

  /** Connected accounts, without tokens. */
  accounts: can(permissions.MARKETING_READ).handler(async ({ context }) => {
    await installed(context)
    return listSocialAccounts(context.tx)
  }),

  /** Remove one account: its scheduled posts are cancelled and its token dropped. */
  disconnect: can(permissions.MARKETING_WRITE)
    .input(Id)
    .handler(async ({ context, input }) => {
      await installed(context)
      const removed = await disconnectSocialAccount(context.tx, context.scope.storeId, input.id)
      if (!removed) throw new ORPCError('NOT_FOUND', { message: 'Account not found' })
      return { ok: true }
    }),

  /**
   * Temporary (plan build order step 4): post a product to chosen accounts now or at a time,
   * to test on Waimers' accounts from localhost before the composer exists.
   */
  postNow: can(permissions.MARKETING_WRITE)
    .input(CreateSocialPostSchema)
    .handler(async ({ context, input }) => {
      const settings = await installed(context)
      const { storeId } = context.scope
      try {
        const created = await createSocialPost(context.tx, storeId, input, {
          storefrontUrl: await storefrontOriginFor(
            context.tx,
            storeId,
            loadEnv(process.env).STOREFRONT_URL,
          ),
          settings,
          createdBy: context.session.user.id,
        })
        // The JPEG copies start now; the minute sweep publishes once the time comes.
        if (context.appJobs) {
          await enqueueAppJob(
            context.appJobs,
            {
              storeId,
              pluginId: SOCIAL_ID,
              name: SOCIAL_JOBS.prepareImage,
              data: { postId: created.postId },
            },
            `image:${created.postId}`,
          )
        }
        return created
      } catch (err) {
        if (err instanceof SocialPostError) throw refuse(err.message as SocialMessageCode)
        throw err
      }
    }),

  /** The store's automations (new product, weekly routine), caption style filled in. */
  automations: can(permissions.MARKETING_READ).handler(async ({ context }) => {
    await installed(context)
    return listSocialAutomations(context.tx)
  }),

  /** Create (no id) or update an automation: accounts and networks, times, caps, caption style. */
  saveAutomation: can(permissions.MARKETING_WRITE)
    .input(z.object({ id: z.uuid().nullable().default(null), automation: AutomationInputSchema }))
    .handler(async ({ context, input }) => {
      await installed(context)
      try {
        return await saveSocialAutomation(
          context.tx,
          context.scope.storeId,
          input.automation,
          input.id,
        )
      } catch (err) {
        if (err instanceof SocialAutomationError) throw refuse(err.code)
        throw err
      }
    }),

  deleteAutomation: can(permissions.MARKETING_WRITE)
    .input(Id)
    .handler(async ({ context, input }) => {
      await installed(context)
      if (!(await deleteSocialAutomation(context.tx, input.id))) {
        throw new ORPCError('NOT_FOUND', { message: 'Automation not found' })
      }
      return { ok: true }
    }),

  /** Release a post that waits for approval (approve first): it goes out at its time, or now. */
  approvePost: can(permissions.MARKETING_SEND)
    .input(Id)
    .handler(async ({ context, input }) => {
      await installed(context)
      if (!(await approveSocialPost(context.tx, input.id))) {
        throw new ORPCError('NOT_FOUND', { message: 'No post waiting for approval' })
      }
      return { ok: true }
    }),

  /**
   * The captions a product post would get on the chosen networks (AI under the product
   * writer's allowance, template otherwise). Nothing is saved; no transaction stays open.
   */
  captionPreview: canDetached(permissions.MARKETING_WRITE)
    .input(SocialCaptionPreviewSchema)
    .handler(({ context, input, signal }) => previewSocialCaption(context, input, signal)),

  /** One post and how each account's copy went. */
  post: can(permissions.MARKETING_READ)
    .input(Id)
    .handler(async ({ context, input }) => {
      await installed(context)
      const found = await getSocialPost(context.tx, input.id)
      if (!found) throw new ORPCError('NOT_FOUND', { message: 'Post not found' })
      return found
    }),
}
