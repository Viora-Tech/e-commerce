/** SOURCE OF TRUTH: what the Inbox AI agent reads besides the chat — WHAT: `inboxAiPack` (matching products, the Knowledge base, policies, the team's past answers and the replies picked in Practice scenarios), with `inboxAiProducts` and `inboxAiPolicies` / WHY: the shopper chat and the admin's practice scenarios must read the same data, so a practice reply is the reply a shopper would get (design §13). */
import { descriptionText, type InboxAgentInput } from '@commerce/ai'
import { inboxMessage, page, product, type StoreTx } from '@commerce/db'
import { and, asc, count, desc, eq, ilike, inArray, isNotNull, ne, or } from 'drizzle-orm'
import { POLICY_TYPES, policyHandle } from '../policies/client'
import { publishedFactEntries } from '../sales-channels/knowledge-service'
import { inboxAiDiscounts } from './ai-discounts'
import { publishedKnowledge } from './knowledge'
import { pickKnowledge, questionWords } from './knowledge-rules'
import { productCards } from './panel'
import type { InboxSettings } from './settings'
import { pickExamples } from './training'

/** Products the agent sees: active ones whose title matches a word of the question. */
const SEARCH_PRODUCTS = 6
/** Past question-and-reply pairs the agent learns from, out of this many matching questions. */
const PAST_ANSWERS = 3
const PAST_CANDIDATES = 30
/** Products a practice question may name. */
const TRAINING_PRODUCTS = 20

/** Active products whose title matches a word of `question`, as the AI reads them. */
export async function inboxAiProducts(
  tx: StoreTx,
  question: string,
): Promise<InboxAgentInput['products']> {
  const words = questionWords(question)
  if (words.length === 0) return []
  const rows = await tx
    .select({ id: product.id, description: product.description })
    .from(product)
    .where(
      and(eq(product.status, 'active'), or(...words.map((w) => ilike(product.title, `%${w}%`)))),
    )
    .limit(SEARCH_PRODUCTS)
  const cards = await productCards(
    tx,
    rows.map((r) => r.id),
  )
  return rows.flatMap((r) => {
    const c = cards[r.id]
    if (!c || c.minPricePaise === null) return []
    return [
      {
        id: c.id,
        title: c.title,
        pricePaise: c.minPricePaise,
        inStock: c.available,
        url: `/products/${c.handle}`,
        summary: descriptionText(r.description).slice(0, 300),
      },
    ]
  })
}

/** The store's published policy pages, as the AI reads them. */
export async function inboxAiPolicies(tx: StoreTx): Promise<InboxAgentInput['policies']> {
  const rows = await tx
    .select({ title: page.title, body: page.body })
    .from(page)
    .where(and(inArray(page.handle, POLICY_TYPES.map(policyHandle)), isNotNull(page.publishedAt)))
  return rows.map((r) => ({ title: r.title, body: descriptionText(r.body).slice(0, 1500) }))
}

/**
 * The team's past answers to questions like this one: earlier shopper messages in other chats that
 * share a word with it, each paired with the first staff reply after it. Most words in common
 * first, then the newest. Notes and cards are never examples.
 */
async function loadPastAnswers(
  tx: StoreTx,
  question: string,
  conversationId: string,
): Promise<InboxAgentInput['pastAnswers']> {
  const words = questionWords(question)
  if (words.length === 0) return []
  const m = inboxMessage
  const asked = await tx
    .select({ id: m.id, conversationId: m.conversationId, body: m.body })
    .from(m)
    .where(
      and(
        eq(m.sender, 'shopper'),
        eq(m.kind, 'text'),
        ne(m.conversationId, conversationId),
        or(...words.map((w) => ilike(m.body, `%${w}%`))),
      ),
    )
    .orderBy(desc(m.id))
    .limit(PAST_CANDIDATES)
  if (asked.length === 0) return []
  const replies = await tx
    .select({ id: m.id, conversationId: m.conversationId, body: m.body })
    .from(m)
    .where(
      and(
        eq(m.sender, 'staff'),
        eq(m.kind, 'text'),
        inArray(m.conversationId, [...new Set(asked.map((a) => a.conversationId))]),
      ),
    )
    .orderBy(asc(m.id))
  const score = (body: string) => words.filter((w) => body.toLowerCase().includes(w)).length
  // `asked` is newest first and the sort is stable, so ties keep the newest.
  const ranked = [...asked].sort((x, y) => score(y.body) - score(x.body))
  const pairs: InboxAgentInput['pastAnswers'] = []
  const used = new Set<string>()
  for (const a of ranked) {
    if (pairs.length === PAST_ANSWERS) break
    if (used.has(a.conversationId)) continue
    const reply = replies.find((r) => r.conversationId === a.conversationId && r.id > a.id)
    if (!reply?.body.trim()) continue
    used.add(a.conversationId)
    pairs.push({ question: a.body, answer: reply.body })
  }
  return pairs
}

/** No conversation: the practice and preview questions are not in any chat. */
const NO_CONVERSATION = '00000000-0000-0000-0000-000000000000'

export type InboxAiPack = Pick<
  InboxAgentInput,
  'products' | 'answers' | 'policies' | 'discounts' | 'pastAnswers' | 'examples'
>

/**
 * What the agent reads for `question` besides the chat itself: matching products, the Knowledge
 * base (Inbox answers first, then the published store facts), policies, the codes any shopper
 * may use now, the team's past answers (when learning is on) and the replies picked in Practice scenarios. Shared by the shopper chat
 * and the admin's practice scenarios, so a preview answers exactly as a shopper would be answered.
 */
export async function inboxAiPack(
  tx: StoreTx,
  storeId: string,
  question: string,
  opts: { settings: InboxSettings; conversationId?: string | undefined },
): Promise<InboxAiPack> {
  return {
    products: await inboxAiProducts(tx, question),
    answers: pickKnowledge(
      [...(await publishedKnowledge(tx)), ...(await publishedFactEntries({ tx, storeId }))],
      question,
    ),
    policies: await inboxAiPolicies(tx),
    discounts: await inboxAiDiscounts(tx),
    pastAnswers: opts.settings.ai.learn
      ? await loadPastAnswers(tx, question, opts.conversationId ?? NO_CONVERSATION)
      : [],
    examples: pickExamples(opts.settings.training.examples, question).map((e) => ({
      question: e.question,
      answer: e.answer,
    })),
  }
}

/** One active product's title for a practice question, cycling through the catalogue by `index`. */
export async function trainingProductTitle(tx: StoreTx, index: number): Promise<string | null> {
  const rows = await tx
    .select({ title: product.title })
    .from(product)
    .where(eq(product.status, 'active'))
    .orderBy(asc(product.title), asc(product.id))
    .limit(TRAINING_PRODUCTS)
  if (rows.length === 0) return null
  return rows[Math.abs(index) % rows.length]?.title ?? null
}

/** How many active products the agent can recommend (Agent › Capabilities' "Your products"). */
export async function activeProductCount(tx: StoreTx): Promise<number> {
  const [row] = await tx.select({ n: count() }).from(product).where(eq(product.status, 'active'))
  return Number(row?.n ?? 0)
}
