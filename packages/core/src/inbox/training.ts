/** SOURCE OF TRUTH: the Inbox AI agent's training, copied from Shopify Inbox's Agent › Practice scenarios (1 Dec 2026) — WHAT: the three practice categories (Sales, Store policies, Support), the simulated shopper questions of each, the replies the merchant picked or wrote (`InboxTrainingSchema`, kept in the Inbox settings beside `ai`), the per-category counts and level, and `pickExamples` (which picked replies the agent reads for a question) / WHY: a picked reply is how the merchant shapes the agent's voice; the admin page, the API and the agent's prompt must agree on one list. Pure: client components import it through `@commerce/core/inbox`. */
import { z } from 'zod'
import { questionWords } from './knowledge-rules'

/** Shopify's three practice categories, in its menu's order. */
export const INBOX_TRAINING_CATEGORIES = ['support', 'store_policies', 'sales'] as const
export type InboxTrainingCategory = (typeof INBOX_TRAINING_CATEGORIES)[number]

/** Most picked replies a store keeps; the oldest goes first. */
export const INBOX_TRAINING_MAX = 60
/** Longest question and reply kept for one example. */
export const INBOX_TRAINING_QUESTION_MAX = 400
export const INBOX_TRAINING_ANSWER_MAX = 1000
/** Picks that fill one level of the "shaping your agent's voice" bar. */
export const INBOX_TRAINING_PER_LEVEL = 10
/** Most picked replies the agent reads for one question. */
const EXAMPLES_PER_ANSWER = 4

export const InboxTrainingExampleSchema = z.object({
  category: z.enum(INBOX_TRAINING_CATEGORIES),
  question: z.string().trim().min(1).max(INBOX_TRAINING_QUESTION_MAX),
  answer: z.string().trim().min(1).max(INBOX_TRAINING_ANSWER_MAX),
  /** Response A, Response B, or "Write response instead". */
  source: z.enum(['a', 'b', 'written']),
  at: z.string().max(40),
})
export type InboxTrainingExample = z.infer<typeof InboxTrainingExampleSchema>

export const InboxTrainingSchema = z.object({
  examples: z.array(InboxTrainingExampleSchema).max(INBOX_TRAINING_MAX).default([]),
})
export type InboxTraining = z.infer<typeof InboxTrainingSchema>

/** What the admin sends when a reply is picked or written; the date is the server's. */
export const InboxTrainingChoiceSchema = InboxTrainingExampleSchema.omit({ at: true })
export type InboxTrainingChoice = z.infer<typeof InboxTrainingChoiceSchema>

/**
 * Simulated shopper questions, like Shopify's ("Can you check whether my order for the Ridge
 * Carbon Running Poles has shipped yet?"). `{product}` becomes one of the store's products.
 */
export const INBOX_TRAINING_QUESTIONS: Record<InboxTrainingCategory, readonly string[]> = {
  support: [
    'Can you check whether my order for the {product} has shipped yet? My order number is #12345.',
    'My {product} arrived damaged. What should I do?',
    'I entered the wrong address for my order. Can it still be changed?',
    'I paid but did not get an order confirmation email. Did my order go through?',
    'How do I track my parcel?',
    'Can I add one more {product} to the order I placed this morning?',
  ],
  store_policies: [
    'What is your return window for items such as the {product}, and are there any conditions for returning used items?',
    'Do you offer cash on delivery?',
    'How long does delivery take to Pune?',
    'Can I exchange the {product} for a different size?',
    'Is there a warranty on the {product}?',
    'Do you charge for shipping on small orders?',
  ],
  sales: [
    'Is the {product} a good choice for a first-time buyer, or should I look at something else?',
    'What is the difference between the {product} and your other best sellers?',
    'Is the {product} in stock right now?',
    'Do you have any offers on the {product} this week?',
    'I am buying a gift under ₹2,000. What would you suggest?',
    'Will the {product} suit everyday use?',
  ],
}

/** The question at `index` (wrapping) of `category`, with `product` put in. */
export function trainingQuestion(
  category: InboxTrainingCategory,
  index: number,
  product: string | null,
): string {
  const list = INBOX_TRAINING_QUESTIONS[category]
  const at = ((index % list.length) + list.length) % list.length
  const raw = list[at] ?? ''
  return raw.replaceAll('{product}', product?.trim() || 'product')
}

/** Every saved list read safely: a broken one is an empty one. */
export function parseInboxTraining(raw: unknown): InboxTraining {
  const parsed = InboxTrainingSchema.safeParse(raw ?? {})
  return parsed.success ? parsed.data : { examples: [] }
}

/** `examples` with `next` added last; the oldest drop off past the cap. */
export function addTrainingExample(
  examples: readonly InboxTrainingExample[],
  next: InboxTrainingExample,
): InboxTrainingExample[] {
  return [...examples, next].slice(-INBOX_TRAINING_MAX)
}

export type InboxTrainingProgress = {
  counts: Record<InboxTrainingCategory, number>
  total: number
  /** 1 until the first ten picks, then 2, and so on. */
  level: number
  /** Picks into the current level, 0 to `INBOX_TRAINING_PER_LEVEL` - 1. */
  intoLevel: number
}

/** The Training sidebar: picks per category and the level bar. */
export function trainingProgress(examples: readonly InboxTrainingExample[]): InboxTrainingProgress {
  const counts = Object.fromEntries(INBOX_TRAINING_CATEGORIES.map((c) => [c, 0])) as Record<
    InboxTrainingCategory,
    number
  >
  for (const e of examples) counts[e.category] += 1
  const total = examples.length
  return {
    counts,
    total,
    level: Math.floor(total / INBOX_TRAINING_PER_LEVEL) + 1,
    intoLevel: total % INBOX_TRAINING_PER_LEVEL,
  }
}

/**
 * The picked replies the agent reads for `question`: those sharing the most words with their
 * question first, then the newest, at most `max`. A store with a few picks always sends some,
 * so the voice carries over to questions it never practised.
 */
export function pickExamples(
  examples: readonly InboxTrainingExample[],
  question: string,
  max = EXAMPLES_PER_ANSWER,
): InboxTrainingExample[] {
  const words = questionWords(question, 12)
  const score = (e: InboxTrainingExample) => {
    const q = e.question.toLowerCase()
    return words.filter((w) => q.includes(w)).length
  }
  return examples
    .map((e, i) => ({ e, i, s: score(e) }))
    .sort((a, b) => b.s - a.s || b.i - a.i)
    .slice(0, max)
    .map((r) => r.e)
}
