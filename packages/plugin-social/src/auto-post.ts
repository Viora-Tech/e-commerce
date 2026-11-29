/** SOURCE OF TRUTH: Social posting automatic posts — WHAT: the `product.published` hook (new-product automation), making an automatic post with one held target per account, and writing its captions (AI per network, template when AI is off, used up or fails the guard) before it is scheduled or sent for approval / WHY: never sold out, never twice for one product and automation, never the same product within `noRepeatDays`, and automation never stops on AI */
import { type StoreTx, store } from '@commerce/db'
import type { AppEventPayload, AppHookContext } from '@commerce/plugins'
import { and, desc, eq, gte, inArray, isNull, notInArray, sql } from 'drizzle-orm'
import {
  automationAccounts,
  newProductDueAt,
  newProductSkipReason,
  postsPerDayFor,
} from './automation-rules'
import { startOfLocalDay } from './best-time'
import { mergeCaptions, parseCaptionStyle, type TemplateFacts } from './caption-template'
import { type SocialMessageCode, socialMessage } from './copy'
import { socialProductLink } from './links'
import {
  type SocialAutomationRow,
  type SocialMedia,
  type SocialNetwork,
  socialAccount,
  socialAutomation,
  socialPost,
  socialPostTarget,
} from './schema'
import { loadSocialState, type SocialSettings } from './settings'
import { type LoadedProduct, loadPostableProduct } from './stock'
import { unpostableReason } from './stock-rules'

export type AutoPostDeps = Pick<AppHookContext, 'storeId' | 'inStore' | 'settingsSecret'> & {
  storefrontUrl: string | null
  log?: ((message: string) => void) | undefined
}

const said = (code: SocialMessageCode) => ({ errorCode: code, errorMessage: socialMessage(code) })

/** The store's name and time zone. */
export async function storeFacts(tx: StoreTx, storeId: string) {
  const [row] = await tx
    .select({ name: store.name, timezone: store.timezone })
    .from(store)
    .where(eq(store.id, storeId))
  return { name: row?.name ?? '', timeZone: row?.timezone || 'Asia/Kolkata' }
}

/** When this product last went out (or is set to), any source; cancelled and failed posts do not count. */
export async function lastPostedAt(tx: StoreTx, productId: string): Promise<Date | null> {
  const [row] = await tx
    .select({ at: socialPost.createdAt })
    .from(socialPost)
    .where(
      and(
        eq(socialPost.productId, productId),
        notInArray(socialPost.status, ['cancelled', 'failed']),
      ),
    )
    .orderBy(desc(socialPost.createdAt))
    .limit(1)
  return row?.at ?? null
}

/** Posts this automation made since `since`. */
export async function automationPostsSince(tx: StoreTx, automationId: string, since: Date) {
  const [row] = await tx
    .select({ n: sql<number>`count(*)::int` })
    .from(socialPost)
    .where(and(eq(socialPost.automationId, automationId), gte(socialPost.createdAt, since)))
  return Number(row?.n ?? 0)
}

export async function connectedAccountChoices(tx: StoreTx) {
  return tx
    .select({ id: socialAccount.id, network: socialAccount.network, status: socialAccount.status })
    .from(socialAccount)
}

/**
 * One automatic post for `product`: held targets (no due time) until its caption is written.
 * A new-product post that already exists for this automation is returned as it is (the event
 * was delivered twice). Null when no account can take it.
 */
export async function createAutoPost(
  tx: StoreTx,
  storeId: string,
  args: {
    automation: SocialAutomationRow
    product: LoadedProduct
    productId: string
    scheduledAt: Date
    storefrontUrl: string | null
    settings: SocialSettings
  },
): Promise<{ postId: string; created: boolean } | null> {
  const { automation, product } = args
  const media: SocialMedia[] = product.media
    .slice(0, 1)
    .map((m) => ({ mediaId: m.mediaId, kind: m.kind, crop: 'portrait' }))
  const accounts = automationAccounts(automation, await connectedAccountChoices(tx), media)
  if (!accounts.length) return null
  const source = automation.kind === 'new_product' ? 'new_product' : 'routine'
  const [post] = await tx
    .insert(socialPost)
    .values({
      storeId,
      productId: args.productId,
      source,
      automationId: automation.id,
      media,
      scheduledAt: args.scheduledAt,
      status: 'draft',
      createdBy: 'automation',
    })
    .onConflictDoNothing()
    .returning({ id: socialPost.id })
  if (!post) {
    const [existing] = await tx
      .select({ id: socialPost.id })
      .from(socialPost)
      .where(
        and(
          eq(socialPost.automationId, automation.id),
          eq(socialPost.productId, args.productId),
          eq(socialPost.source, 'new_product'),
        ),
      )
    return existing ? { postId: existing.id, created: false } : null
  }
  if (args.storefrontUrl) {
    const linkUrl = socialProductLink({
      storefrontUrl: args.storefrontUrl,
      handle: product.handle,
      network: 'facebook',
      postId: post.id,
      utm: args.settings.utm,
    })
    await tx.update(socialPost).set({ linkUrl }).where(eq(socialPost.id, post.id))
  }
  await tx
    .insert(socialPostTarget)
    .values(
      accounts.map((a) => ({
        storeId,
        postId: post.id,
        accountId: a.id,
        dueAt: null,
        ...said('awaiting_caption'),
      })),
    )
    .onConflictDoNothing()
  return { postId: post.id, created: true }
}

/**
 * `product.published`: when the new-product automation is on, post the product `delayMinutes`
 * later (inside the automation's window), unless it is sold out, has no picture, was posted within `noRepeatDays`, or today's cap is reached. Runs at
 * least once: a second delivery finds the same post (unique per automation and product).
 */
export async function onProductPublished(
  deps: AutoPostDeps,
  payload: Pick<AppEventPayload, 'productId'>,
  now = new Date(),
): Promise<void> {
  const productId = payload.productId
  if (!productId) return
  const made = await deps.inStore(async (tx) => {
    const { installed, settings } = await loadSocialState(tx, deps.storeId)
    if (!installed) return null
    const [automation] = await tx
      .select()
      .from(socialAutomation)
      .where(and(eq(socialAutomation.kind, 'new_product'), eq(socialAutomation.enabled, true)))
      .limit(1)
    if (!automation) return null
    const product = await loadPostableProduct(tx, productId)
    const facts = await storeFacts(tx, deps.storeId)
    const [existing] = await tx
      .select({ id: socialPost.id })
      .from(socialPost)
      .where(and(eq(socialPost.automationId, automation.id), eq(socialPost.productId, productId)))
    const skip = existing
      ? null
      : newProductSkipReason({
          // Sold out is always skipped (publish checks again), whatever `skip_sold_out` says.
          unpostable: unpostableReason(product),
          lastPostedAt: await lastPostedAt(tx, productId),
          noRepeatDays: automation.noRepeatDays,
          postedToday: await automationPostsSince(
            tx,
            automation.id,
            startOfLocalDay(now, facts.timeZone),
          ),
          dailyCap: postsPerDayFor('new_product', automation.postsPerDay),
          accounts: product
            ? automationAccounts(
                automation,
                await connectedAccountChoices(tx),
                product.media.slice(0, 1),
              ).length
            : 0,
          now,
        })
    if (skip || !product) {
      deps.log?.(`New product not posted: ${socialMessage(skip ?? 'product_gone')}`)
      return null
    }
    return createAutoPost(tx, deps.storeId, {
      automation,
      product,
      productId,
      scheduledAt: newProductDueAt(
        now,
        automation.delayMinutes,
        { from: automation.windowFrom, to: automation.windowTo },
        facts.timeZone,
      ),
      storefrontUrl: deps.storefrontUrl,
      settings,
    })
  })
  if (made) await writeAutoCaption(deps, made.postId, now)
}

/**
 * Write an automatic post's captions and release it: AI captions per network when the
 * automation asks for them and AI admits the call, the template otherwise (or for a network
 * whose AI caption failed the guard). Then the post is scheduled, or waits for approval when
 * the automation or the store says approve first. Only a `draft` post is touched, so a retry
 * after it was released is a no-op.
 */
export async function writeAutoCaption(
  deps: AutoPostDeps,
  postId: string,
  now = new Date(),
): Promise<void> {
  const prep = await deps.inStore(async (tx) => {
    const [post] = await tx.select().from(socialPost).where(eq(socialPost.id, postId))
    if (post?.status !== 'draft' || post.source === 'manual' || !post.productId) return null
    const [automation] = post.automationId
      ? await tx.select().from(socialAutomation).where(eq(socialAutomation.id, post.automationId))
      : []
    const targets = await tx
      .select({ id: socialPostTarget.id, network: socialAccount.network })
      .from(socialPostTarget)
      .innerJoin(socialAccount, eq(socialAccount.id, socialPostTarget.accountId))
      .where(and(eq(socialPostTarget.postId, postId), eq(socialPostTarget.status, 'scheduled')))
    const { settings } = await loadSocialState(tx, deps.storeId)
    const { socialCaptionProductFacts } = await import('@commerce/core/ai-runtime')
    const facts = await socialCaptionProductFacts(tx, post.productId)
    const shop = await storeFacts(tx, deps.storeId)
    return { post, automation, targets, settings, facts, shop }
  })
  if (!prep?.facts) return
  const { post, automation, targets, settings, facts } = prep
  const style = parseCaptionStyle(automation?.captionStyle)
  const networks = [...new Set(targets.map((t) => t.network))] as SocialNetwork[]
  const template: TemplateFacts = {
    title: facts.title,
    storeName: prep.shop.name,
    collection: facts.collection,
    pricePaise: facts.pricePaise,
    includePrice: style.includePrice,
    cta: style.cta,
    language: settings.language,
  }
  let ai: { captions: Partial<Record<SocialNetwork, string>>; hashtags: string[] } | null = null
  if (style.mode === 'ai' && networks.length) {
    const { writeSocialCaption } = await import('@commerce/core/ai-runtime')
    const run = await writeSocialCaption({
      storeId: deps.storeId,
      inStore: deps.inStore,
      input: {
        networks,
        storeName: prep.shop.name,
        brandVoice: settings.brandVoice,
        language: settings.language,
        tone: style.tone,
        emoji: style.emoji,
        hashtagCount: style.hashtagCount,
        cta: style.cta,
        title: facts.title,
        description: facts.description,
        collection: facts.collection,
        includePrice: style.includePrice,
        pricePaise: facts.pricePaise,
        mrpPaise: facts.mrpPaise,
      },
      photoIds: facts.mediaIds,
      settingsSecret: deps.settingsSecret,
    })
    if (run.ok) ai = run.caption
    else deps.log?.(`Template caption used (${run.reason})`)
  }
  const merged = mergeCaptions(networks, ai, template, settings.defaultHashtags, style.hashtagCount)
  const approve = Boolean(automation?.approveFirst) || settings.approveFirst
  await deps.inStore((tx) =>
    releasePost(tx, { postId, targets, merged, approve, scheduledAt: post.scheduledAt, now }),
  )
}

async function releasePost(
  tx: StoreTx,
  args: {
    postId: string
    targets: { id: string; network: SocialNetwork }[]
    merged: ReturnType<typeof mergeCaptions>
    approve: boolean
    scheduledAt: Date | null
    now: Date
  },
) {
  const { merged, now } = args
  const base = merged.captions.facebook ?? Object.values(merged.captions)[0] ?? ''
  const released = await tx
    .update(socialPost)
    .set({
      caption: base,
      hashtags: merged.hashtags,
      aiWritten: merged.aiWritten,
      status: args.approve ? 'needs_approval' : 'scheduled',
      updatedAt: now,
    })
    .where(and(eq(socialPost.id, args.postId), eq(socialPost.status, 'draft')))
    .returning({ id: socialPost.id })
  if (!released.length) return
  const dueAt = args.scheduledAt && args.scheduledAt > now ? args.scheduledAt : now
  for (const t of args.targets) {
    const caption = merged.captions[t.network]
    await tx
      .update(socialPostTarget)
      .set({
        captionOverride: caption && caption !== base ? caption : null,
        dueAt: args.approve ? null : dueAt,
        ...(args.approve ? said('awaiting_approval') : { errorCode: null, errorMessage: null }),
        updatedAt: now,
      })
      .where(
        and(
          eq(socialPostTarget.id, t.id),
          eq(socialPostTarget.status, 'scheduled'),
          isNull(socialPostTarget.dueAt),
        ),
      )
  }
}

/** Merchant approved a post waiting for approval: its held targets are due at its time (or now). */
export async function approveSocialPost(tx: StoreTx, postId: string, now = new Date()) {
  const [post] = await tx
    .update(socialPost)
    .set({ status: 'scheduled', updatedAt: now })
    .where(and(eq(socialPost.id, postId), eq(socialPost.status, 'needs_approval')))
    .returning({ scheduledAt: socialPost.scheduledAt })
  if (!post) return false
  const dueAt = post.scheduledAt && post.scheduledAt > now ? post.scheduledAt : now
  await tx
    .update(socialPostTarget)
    .set({ dueAt, errorCode: null, errorMessage: null, updatedAt: now })
    .where(
      and(
        eq(socialPostTarget.postId, postId),
        eq(socialPostTarget.status, 'scheduled'),
        inArray(socialPostTarget.errorCode, ['awaiting_approval']),
      ),
    )
  return true
}
