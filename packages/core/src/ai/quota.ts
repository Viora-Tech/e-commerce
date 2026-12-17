/** SOURCE OF TRUTH: AI call admission (feature switch, plan, monthly quota) — WHAT decides whether a store may make one more AI call and counts it / WHY the API guard and the worker's bulk runs admit and meter calls the same way */
import {
  type AiFeature,
  type AiPlan,
  aiMonth,
  checkQuota,
  isUnlimitedStore,
  type ModelTier,
  PLAN_QUOTAS,
  TIER_CALL_WEIGHT,
  tierFor,
} from '@commerce/ai'
import { type StoreTx, store } from '@commerce/db'
import { eq } from 'drizzle-orm'
import type { StoreContext } from '../context'
import { loadAiSettings, type StoreAiSettings } from './settings'
import { aiUsageForMonth, recordAiUsage } from './usage'

export type AiStoreFacts = { name: string; slug: string; currency: string; timezone: string }

/** The store row bits AI features need (name for prompts, slug for the unlimited list). */
export async function aiStoreFacts(tx: StoreTx, storeId: string): Promise<AiStoreFacts> {
  const [row] = await tx
    .select({
      name: store.name,
      slug: store.slug,
      currency: store.currency,
      timezone: store.timezone,
    })
    .from(store)
    .where(eq(store.id, storeId))
  return row ?? { name: 'your store', slug: '', currency: 'INR', timezone: 'Asia/Kolkata' }
}

/**
 * The plan that applies: the platform's own stores (AI_UNLIMITED_STORES) get Pro's tier. Their
 * separate no-quota bypass is in `admitAiCall`; Pro itself stops at its monthly credits.
 */
export function effectiveAiPlan(slug: string, stored: AiPlan): AiPlan {
  return slug && isUnlimitedStore(slug) ? 'pro' : stored
}

/**
 * The AI allowance left this month, as `admitAiCall` counts it: the plan's credits and bought
 * ones less what was used. Null for the platform's own unlimited stores.
 */
export async function aiAllowanceLeft(
  ctx: StoreContext,
  now: Date = new Date(),
): Promise<{ credits: number; calls: number | null; tokens: number | null } | null> {
  const [settings, facts, used] = await Promise.all([
    loadAiSettings(ctx),
    aiStoreFacts(ctx.tx, ctx.storeId),
    aiUsageForMonth(ctx, aiMonth(now)),
  ])
  if (facts.slug && isUnlimitedStore(facts.slug)) return null
  const quota = PLAN_QUOTAS[effectiveAiPlan(facts.slug, settings.plan)]
  const left = (cap: number | null, spent: number) =>
    cap === null ? null : Math.max(0, cap - spent)
  return {
    credits: Math.max(0, quota.credits + Math.max(0, settings.extraCredits) - used.total.credits),
    calls: left(quota.calls, used.total.calls),
    tokens: left(quota.tokens, used.total.inputTokens + used.total.outputTokens),
  }
}

export type AiAdmission =
  | {
      ok: true
      plan: AiPlan
      tier: ModelTier
      month: string
      settings: StoreAiSettings
      store: AiStoreFacts
    }
  | { ok: false; reason: 'feature_off' }
  | { ok: false; reason: 'quota'; limit: 'credits' | 'calls' | 'tokens'; month: string }

/**
 * Admits one call of `feature` for the store and counts it (as `TIER_CALL_WEIGHT` requests:
 * a "Best" quality write costs more of the allowance). Runs inside the caller's transaction.
 * `onTier` fixes the model tier for a call the store's writing quality should not move.
 */
export async function admitAiCall(
  ctx: StoreContext,
  feature: AiFeature,
  now: Date = new Date(),
  onTier?: ModelTier,
): Promise<AiAdmission> {
  const month = aiMonth(now)
  const settings = await loadAiSettings(ctx)
  if (!settings.features[feature]) return { ok: false, reason: 'feature_off' }
  const facts = await aiStoreFacts(ctx.tx, ctx.storeId)
  const plan = effectiveAiPlan(facts.slug, settings.plan)
  const used = await aiUsageForMonth(ctx, month)
  // The platform's own stores (AI_UNLIMITED_STORES) are never limited; Pro shares their tier
  // but has 15,000 credits a month.
  const quota =
    facts.slug && isUnlimitedStore(facts.slug)
      ? ({ ok: true } as const)
      : checkQuota(plan, used.total, settings.extraCredits)
  if (!quota.ok) return { ok: false, reason: 'quota', limit: quota.reason, month }
  const tier = onTier ?? tierFor(feature, settings.writingQuality)
  await recordAiUsage(ctx, { month, feature, calls: TIER_CALL_WEIGHT[tier] })
  return { ok: true, plan, tier, month, settings, store: facts }
}
