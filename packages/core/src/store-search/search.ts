/** SOURCE OF TRUTH: searchStore — WHAT: one word search (Postgres full text, migration 0305) over a store's own words: active product titles and descriptions, published policies, pages and blog posts, the Knowledge base (Inbox answers and published Agentic sales facts) and the team's past chat replies, each hit with its source (kind, title, admin and storefront link) / WHY: Ask AI and Inbox AI answer "what is the warranty", "do you ship to Pune" from the store's own text and show where it came from. Sales, stock and prices are never answered from here: they stay on the live data tools. Search by meaning (embeddings) is out of scope until word search is shown to miss. */
import {
  article,
  blog,
  inboxKnowledge,
  inboxMessage,
  page,
  product,
  type StoreTx,
} from '@commerce/db'
import { and, eq, inArray, isNotNull, lte, notInArray, or, type SQL, sql } from 'drizzle-orm'
import { richTextToText } from '../blog/text'
import { notSystemTest } from '../catalog/system-test'
import type { StoreContext } from '../context'
import { POLICY_TYPES, type PolicyType, policyHandle, policyPath } from '../policies/client'
import { publishedFactEntries } from '../sales-channels/knowledge-service'
import { scrubContact, searchSnippet } from './snippet'

export const STORE_SEARCH_KINDS = [
  'product',
  'policy',
  'page',
  'article',
  'knowledge',
  'reply',
] as const
export type StoreSearchKind = (typeof STORE_SEARCH_KINDS)[number]

/** One found piece of store text and where it lives. */
export type StoreSearchHit = {
  kind: StoreSearchKind
  /** Row id; `fact:<n>` for an Agentic sales fact, the chat id for a past reply. */
  id: string
  /** Product, page, policy or post title; the Knowledge base question; the shopper's question. */
  title: string
  /** The lines that answer the question (for a past reply: the team's reply). */
  text: string
  /** Product handle, for the assistant's product tools. Null for other kinds. */
  handle: string | null
  /** Where the merchant opens it in the admin. */
  adminPath: string
  /** Where shoppers see it, when it is public. */
  storePath: string | null
  /** Higher is better; comparable across kinds. */
  score: number
}

export type StoreSearchOptions = {
  /** Kinds to search; all by default. */
  kinds?: readonly StoreSearchKind[] | undefined
  /** Most hits overall (default 8, at most 20). */
  limit?: number | undefined
  /** Most hits of one kind, so one long catalogue never crowds out the policy (default 3). */
  perKind?: number | undefined
  /** A chat to leave out of past replies (the one being answered). */
  excludeConversationId?: string | undefined
  now?: Date | undefined
}

/** Question words kept, so a pasted paragraph stays a cheap query. */
const MAX_LEXEMES = 12
/** Rows read per kind before snippets and the final cut. */
const CANDIDATES = 12
/**
 * Curated answers beat a passing mention: a Knowledge base entry or a policy that matches as
 * many words as a product description should come first.
 */
const KIND_WEIGHT: Record<StoreSearchKind, number> = {
  knowledge: 1.25,
  policy: 1.15,
  reply: 1,
  page: 1,
  article: 0.95,
  product: 1,
}

const POLICY_HANDLES: string[] = POLICY_TYPES.map(policyHandle)

/** The question's English stems with stop words gone ("what is the warranty" -> warranti). */
async function questionLexemes(tx: StoreTx, query: string): Promise<string[]> {
  const rows = await tx.execute<{ w: string }>(
    sql`select unnest(tsvector_to_array(to_tsvector('english'::regconfig, ${query}))) as w`,
  )
  return [...rows].map((r) => r.w).slice(0, MAX_LEXEMES)
}

const quote = (lexeme: string) => `'${lexeme.replace(/\\/g, '\\\\').replace(/'/g, "''")}'`

/** Scoring parts for one document expression: matched words share, plus Postgres rank. */
function scoring(doc: SQL, lexemes: readonly string[]) {
  const any = sql`${lexemes.map(quote).join(' | ')}::tsquery`
  const covered = sql.join(
    lexemes.map((l) => sql`(${doc} @@ ${quote(l)}::tsquery)::int`),
    sql` + `,
  )
  return {
    where: sql`${doc} @@ ${any}`,
    // 0..1 for the share of question words found, plus up to 0.5 for weight and density.
    score: sql<number>`((${covered})::float8 / ${lexemes.length} + 0.5 * ts_rank(${doc}, ${any}, 32))`,
  }
}

const PRODUCT_DOC = sql`product_search_doc(${product.title}, ${product.vendor}, ${product.productType}, ${product.tags}, ${product.description})`
const PAGE_DOC = sql`search_doc(${page.title}, search_rich_text(${page.body}))`
const ARTICLE_DOC = sql`article_search_doc(${article.title}, ${article.tags}, ${article.excerpt}, ${article.body})`
const KNOWLEDGE_DOC = sql`search_doc(${inboxKnowledge.title}, ${inboxKnowledge.answer})`
const QUESTION_DOC = sql`to_tsvector('english'::regconfig, ${inboxMessage.body})`

type Found = Omit<StoreSearchHit, 'text'> & { body: string }

async function products(ctx: StoreContext, lexemes: string[]): Promise<Found[]> {
  const s = scoring(PRODUCT_DOC, lexemes)
  const rows = await ctx.tx
    .select({
      id: product.id,
      title: product.title,
      handle: product.handle,
      description: product.description,
      score: s.score,
    })
    .from(product)
    .where(
      and(
        eq(product.storeId, ctx.storeId),
        eq(product.status, 'active'),
        eq(product.isGiftCard, false),
        notSystemTest,
        s.where,
      ),
    )
    .orderBy(sql`${s.score} desc`)
    .limit(CANDIDATES)
  return rows.map((r) => ({
    kind: 'product',
    id: r.id,
    title: r.title,
    body: richTextToText(r.description),
    handle: r.handle,
    adminPath: `/products/${r.id}`,
    storePath: `/products/${r.handle}`,
    score: Number(r.score),
  }))
}

async function pages(ctx: StoreContext, lexemes: string[], policies: boolean): Promise<Found[]> {
  const s = scoring(PAGE_DOC, lexemes)
  const rows = await ctx.tx
    .select({
      id: page.id,
      title: page.title,
      handle: page.handle,
      body: page.body,
      score: s.score,
    })
    .from(page)
    .where(
      and(
        eq(page.storeId, ctx.storeId),
        isNotNull(page.publishedAt),
        policies ? inArray(page.handle, POLICY_HANDLES) : notInArray(page.handle, POLICY_HANDLES),
        s.where,
      ),
    )
    .orderBy(sql`${s.score} desc`)
    .limit(CANDIDATES)
  return rows.map((r) => ({
    kind: policies ? 'policy' : 'page',
    id: r.id,
    title: r.title,
    body: richTextToText(r.body),
    handle: null,
    adminPath: policies ? `/settings/policies/${r.handle}` : `/online-store/pages/${r.id}`,
    storePath: policies ? policyPath(r.handle as PolicyType) : `/pages/${r.handle}`,
    score: Number(r.score),
  }))
}

async function articles(ctx: StoreContext, lexemes: string[], now: Date): Promise<Found[]> {
  const s = scoring(ARTICLE_DOC, lexemes)
  const rows = await ctx.tx
    .select({
      id: article.id,
      title: article.title,
      handle: article.handle,
      blogHandle: blog.handle,
      excerpt: article.excerpt,
      body: article.body,
      score: s.score,
    })
    .from(article)
    .innerJoin(blog, eq(blog.id, article.blogId))
    .where(
      and(
        eq(article.storeId, ctx.storeId),
        or(
          eq(article.status, 'published'),
          and(eq(article.status, 'scheduled'), lte(article.publishedAt, now)),
        ),
        s.where,
      ),
    )
    .orderBy(sql`${s.score} desc`)
    .limit(CANDIDATES)
  return rows.map((r) => ({
    kind: 'article',
    id: r.id,
    title: r.title,
    body: [r.excerpt ?? '', richTextToText(r.body)].filter(Boolean).join('\n'),
    handle: null,
    adminPath: `/content/blog-posts/${r.id}`,
    storePath: `/blogs/${r.blogHandle}/${r.handle}`,
    score: Number(r.score),
  }))
}

/** Published Inbox answers (indexed) and published Agentic sales facts (a handful, ranked inline). */
async function knowledge(ctx: StoreContext, lexemes: string[]): Promise<Found[]> {
  const s = scoring(KNOWLEDGE_DOC, lexemes)
  const rows = await ctx.tx
    .select({
      id: inboxKnowledge.id,
      title: inboxKnowledge.title,
      answer: inboxKnowledge.answer,
      score: s.score,
    })
    .from(inboxKnowledge)
    .where(
      and(eq(inboxKnowledge.storeId, ctx.storeId), eq(inboxKnowledge.published, true), s.where),
    )
    .orderBy(sql`${s.score} desc`)
    .limit(CANDIDATES)
  const found: Found[] = rows.map((r) => ({
    kind: 'knowledge',
    id: r.id,
    title: r.title,
    body: r.answer,
    handle: null,
    adminPath: '/sales-channels/inbox/knowledge',
    storePath: null,
    score: Number(r.score),
  }))
  const facts = await publishedFactEntries(ctx)
  if (facts.length === 0) return found
  const doc = sql`search_doc(f.title, f.answer)`
  const f = scoring(doc, lexemes)
  const ranked = await ctx.tx.execute<{ n: number; score: number }>(sql`
    select (f.n - 1)::int as n, ${f.score} as score
    from (
      select e.v ->> 'title' as title, e.v ->> 'answer' as answer, e.n
      from jsonb_array_elements(${JSON.stringify(facts)}::jsonb) with ordinality as e(v, n)
    ) f
    where ${f.where}`)
  for (const r of ranked) {
    const fact = facts[r.n]
    if (!fact) continue
    found.push({
      kind: 'knowledge',
      id: `fact:${r.n}`,
      title: fact.title,
      body: fact.answer,
      handle: null,
      adminPath: '/sales-channels/agentic/knowledge',
      storePath: null,
      score: Number(r.score),
    })
  }
  return found
}

/**
 * Shopper questions like this one in other chats, each paired with the team's first reply
 * after it (AI and system messages are not the team's words). One pair per chat; contact
 * details are hidden from both sides.
 */
async function replies(
  ctx: StoreContext,
  lexemes: string[],
  excludeConversationId: string | undefined,
): Promise<Found[]> {
  const s = scoring(QUESTION_DOC, lexemes)
  const m = inboxMessage
  const rows = await ctx.tx.execute<{
    conversation_id: string
    question: string
    reply: string
    score: number
  }>(sql`
    select distinct on (q.conversation_id) q.conversation_id, q.body as question, r.body as reply, q.score
    from (
      select ${m.id} as id, ${m.conversationId} as conversation_id, ${m.body} as body, ${s.score} as score
      from ${m}
      where ${m.storeId} = ${ctx.storeId}
        and ${m.sender} = 'shopper' and ${m.kind} = 'text'
        and ${s.where}
        ${excludeConversationId ? sql`and ${m.conversationId} <> ${excludeConversationId}` : sql``}
      order by score desc, ${m.id} desc
      limit ${CANDIDATES * 3}
    ) q
    join lateral (
      select r.body from ${m} r
      where r.store_id = ${ctx.storeId} and r.conversation_id = q.conversation_id
        and r.sender = 'staff' and r.kind = 'text' and r.id > q.id
        and btrim(r.body) <> ''
      order by r.id asc limit 1
    ) r on true
    order by q.conversation_id, q.score desc`)
  return [...rows].map((r) => ({
    kind: 'reply' as const,
    id: r.conversation_id,
    title: scrubContact(r.question).slice(0, 200),
    body: scrubContact(r.reply),
    handle: null,
    adminPath: `/sales-channels/inbox/conversations?id=${r.conversation_id}`,
    storePath: null,
    score: Number(r.score),
  }))
}

/** Best first; at most `perKind` of one kind, then `limit` overall. */
export function rankHits<T extends { kind: StoreSearchKind; score: number }>(
  hits: readonly T[],
  limit: number,
  perKind: number,
): T[] {
  const weighted = hits
    .map((h) => ({ h, w: h.score * KIND_WEIGHT[h.kind] }))
    .sort((a, b) => b.w - a.w)
  const per = new Map<StoreSearchKind, number>()
  const out: T[] = []
  for (const { h, w } of weighted) {
    const n = per.get(h.kind) ?? 0
    if (n >= perKind) continue
    per.set(h.kind, n + 1)
    out.push({ ...h, score: Math.round(w * 1000) / 1000 })
    if (out.length >= limit) break
  }
  return out
}

/**
 * Search the store's own words for `query`. Runs inside the caller's `withStore` transaction
 * (row level security keeps it to that store) and also filters every table by `ctx.storeId`.
 * A query with no searchable word ("is it?") finds nothing.
 */
export async function searchStore(
  ctx: StoreContext,
  query: string,
  opts: StoreSearchOptions = {},
): Promise<StoreSearchHit[]> {
  const text = query.trim().slice(0, 500)
  if (!text) return []
  const lexemes = await questionLexemes(ctx.tx, text)
  if (lexemes.length === 0) return []
  const kinds = new Set(opts.kinds ?? STORE_SEARCH_KINDS)
  const limit = Math.min(Math.max(opts.limit ?? 8, 1), 20)
  const perKind = Math.max(opts.perKind ?? 3, 1)
  const now = opts.now ?? new Date()
  const found: Found[] = []
  if (kinds.has('knowledge')) found.push(...(await knowledge(ctx, lexemes)))
  if (kinds.has('policy')) found.push(...(await pages(ctx, lexemes, true)))
  if (kinds.has('product')) found.push(...(await products(ctx, lexemes)))
  if (kinds.has('page')) found.push(...(await pages(ctx, lexemes, false)))
  if (kinds.has('article')) found.push(...(await articles(ctx, lexemes, now)))
  if (kinds.has('reply')) found.push(...(await replies(ctx, lexemes, opts.excludeConversationId)))
  return rankHits(found, limit, perKind).map(({ body, ...hit }) => ({
    ...hit,
    text:
      hit.kind === 'knowledge' || hit.kind === 'reply'
        ? body.slice(0, 600)
        : searchSnippet(body, lexemes),
  }))
}
