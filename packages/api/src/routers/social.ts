/** SOURCE OF TRUTH: the Social posting router — WHAT: what the Meta popup needs, finishing the connect, listing and disconnecting accounts, a temporary "post now" for testing on real accounts from localhost, the automations (new product, weekly routine), approving a waiting post and the caption preview / WHY: the admin screens (built after the SS capture) and any test go through one checked path; tokens never leave the server */
import { loadEnv, settingsSecret } from '@commerce/config'
import {
  enqueueAppJob,
  liveThemeSettings,
  META_GRAPH_VERSION,
  permissions,
  storefrontOriginFor,
} from '@commerce/core'
import type { StoreTx } from '@commerce/db'
import {
  AutomationInputSchema,
  approveSocialPost,
  bestSlots,
  CreateSocialPostSchema,
  cancelSocialPost,
  createSocialPost,
  deleteSocialAutomation,
  disconnectSocialAccount,
  discoverSocialAccounts,
  getSocialPost,
  ListSocialPostsSchema,
  listSocialAccounts,
  listSocialAutomations,
  listSocialPosts,
  loadSocialState,
  MetaGraphError,
  markSocialTargetPosted,
  patchSocialSettings,
  publicSocialSettings,
  removeSocialXKeys,
  retrySocialTarget,
  SOCIAL_CONNECTORS,
  SOCIAL_ID,
  SOCIAL_JOBS,
  SOCIAL_NETWORKS,
  SOCIAL_PERMISSIONS,
  SOCIAL_X_SCOPES,
  SocialAutomationError,
  SocialConnectError,
  SocialConnectSchema,
  type SocialMessageCode,
  SocialPostError,
  SocialSettingsInputSchema,
  SocialXAssistedSchema,
  SocialXKeysSchema,
  saveAssistedXAccount,
  saveSocialAccounts,
  saveSocialAutomation,
  saveSocialXKeys,
  socialMessage,
  socialMetaApp,
  socialStats,
  socialXCallbackUrl,
  storeFacts,
  UpdateSocialPostSchema,
  updateSocialPost,
} from '@commerce/plugin-social/server'
import { ORPCError } from '@orpc/server'
import { z } from 'zod'
import { can, canDetached } from '../procedures'
import {
  previewSocialCaption,
  SocialCaptionPreviewSchema,
} from '../services/social-caption.service'

type Ctx = { tx: StoreTx; scope: { storeId: string } }

/** The live theme's logo as an absolute URL (a root-relative one on the storefront), or null. */
async function storeLogo(tx: StoreTx, storeId: string): Promise<string | null> {
  try {
    const url = (await liveThemeSettings(tx, storeId)).brand.logo?.url
    if (!url) return null
    if (/^https?:\/\//i.test(url)) return url
    if (!url.startsWith('/')) return null
    const origin = await storefrontOriginFor(tx, storeId, loadEnv(process.env).STOREFRONT_URL)
    return `${origin.replace(/\/$/, '')}${url}`
  } catch {
    return null
  }
}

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

/** Make a post and start its JPEG copies; the minute sweep publishes once the time comes. */
async function createPost(
  context: Ctx & {
    session: { user: { id: string } }
    appJobs?: Parameters<typeof enqueueAppJob>[0] | null | undefined
  },
  input: z.output<typeof CreateSocialPostSchema>,
) {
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
}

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
    .handler(({ context, input }) => createPost(context, input)),

  /** The composer: a product or uploaded files to chosen accounts, now, later or after approval. */
  createPost: can(permissions.MARKETING_WRITE)
    .input(CreateSocialPostSchema)
    .handler(({ context, input }) => createPost(context, input)),

  /** Change the words or time of a post nothing of which has gone out yet. */
  updatePost: can(permissions.MARKETING_WRITE)
    .input(UpdateSocialPostSchema)
    .handler(async ({ context, input }) => {
      await installed(context)
      if (!(await updateSocialPost(context.tx, input))) {
        throw new ORPCError('PRECONDITION_FAILED', {
          message: 'This post has started going out and can no longer be edited',
        })
      }
      return { ok: true }
    }),

  /** The queue, calendar and Home lists: posts with each account's result. */
  posts: can(permissions.MARKETING_READ)
    .input(ListSocialPostsSchema)
    .handler(async ({ context, input }) => {
      await installed(context)
      return listSocialPosts(context.tx, input)
    }),

  /** Home's counts and the Posts tab counts. */
  stats: can(permissions.MARKETING_READ).handler(async ({ context }) => {
    await installed(context)
    return socialStats(context.tx)
  }),

  /** Add the free X account (no API keys): its posts wait for the merchant to tap Post on X. */
  addXAssisted: can(permissions.MARKETING_WRITE)
    .input(SocialXAssistedSchema)
    .handler(async ({ context, input }) => {
      await installed(context)
      const id = await saveAssistedXAccount(context.tx, context.scope.storeId, input, {
        settingsSecret: settingsSecret(),
        connectedBy: context.session.user.id,
      })
      return { id }
    }),

  /** The merchant posted an X copy from its "Post to X" link. */
  markPosted: can(permissions.MARKETING_SEND)
    .input(Id)
    .handler(async ({ context, input }) => {
      await installed(context)
      if (!(await markSocialTargetPosted(context.tx, input.id))) {
        throw new ORPCError('PRECONDITION_FAILED', { message: 'This copy is not waiting on X' })
      }
      return { ok: true }
    }),

  /** Send one failed account's copy again now. */
  retryTarget: can(permissions.MARKETING_SEND)
    .input(Id)
    .handler(async ({ context, input }) => {
      await installed(context)
      const r = await retrySocialTarget(context.tx, input.id)
      if (!r.ok && r.code === 'account_removed') throw refuse('account_removed')
      if (!r.ok) throw new ORPCError('NOT_FOUND', { message: 'Nothing to retry' })
      return { ok: true }
    }),

  /** Cancel what has not gone out yet. */
  cancelPost: can(permissions.MARKETING_WRITE)
    .input(Id)
    .handler(async ({ context, input }) => {
      await installed(context)
      if (!(await cancelSocialPost(context.tx, input.id))) {
        throw new ORPCError('NOT_FOUND', { message: 'Nothing left to cancel' })
      }
      return { ok: true }
    }),

  /** Caption defaults, approvals, links, the store's time zone, best times and each network's limits. */
  settings: can(permissions.MARKETING_READ).handler(async ({ context }) => {
    const settings = await installed(context)
    const { storeId } = context.scope
    const { timeZone, name } = await storeFacts(context.tx, storeId)
    return {
      settings: publicSocialSettings(settings),
      timeZone,
      // The composer preview's header when no account is picked: the store's name and logo.
      store: { name, logoUrl: await storeLogo(context.tx, storeId) },
      x: {
        callbackUrl: socialXCallbackUrl(loadEnv(process.env).ADMIN_URL),
        scopes: SOCIAL_X_SCOPES,
        // The X connector (OAuth and posting) is not built yet: keys can be saved now.
        connectReady: false,
      },
      networks: SOCIAL_NETWORKS.map((n) => ({
        ...SOCIAL_CONNECTORS[n],
        bestTimes: { weekday: bestSlots([n], 2), weekend: bestSlots([n], 6) },
      })),
    }
  }),

  saveSettings: can(permissions.MARKETING_WRITE)
    .input(SocialSettingsInputSchema)
    .handler(async ({ context, input }) => {
      await installed(context)
      return publicSocialSettings(
        await patchSocialSettings(context.tx, context.scope.storeId, input),
      )
    }),

  /** The store's own X developer keys (X bills the app owner per post; the merchant pays X). */
  saveXKeys: can(permissions.MARKETING_WRITE)
    .input(SocialXKeysSchema)
    .handler(async ({ context, input }) => {
      await installed(context)
      const next = await saveSocialXKeys(context.tx, context.scope.storeId, input, settingsSecret())
      return publicSocialSettings(next)
    }),

  removeXKeys: can(permissions.MARKETING_WRITE).handler(async ({ context }) => {
    await installed(context)
    return publicSocialSettings(await removeSocialXKeys(context.tx, context.scope.storeId))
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
