# Store search for Ask AI and Inbox AI (word search, with sources)

Branch: `dev` (committed straight to dev, not pushed). Migration **0305_store_search** (journal
`when` 1798800000000).

## What it does

- One search per store over the store's own words: active product titles, brands, types, tags
  and descriptions; published policies; published pages; published blog posts; the Knowledge
  base (published Inbox answers and published Agentic sales facts); the team's past chat
  replies (a shopper question in another chat, paired with the team's first reply after it).
- Word search only: Postgres full text (`english` config), stems and stop words handled by
  Postgres. Any question word may match; score = share of question words found + Postgres
  rank (title words weigh more), a small boost for Knowledge base (x1.25) and policies (x1.15),
  at most 3 hits per kind, 8 overall. No embeddings, no new service.
- Ask AI gets a read tool `storeSearch` (needs Products read; past chats only for members with
  Inbox read). The prompt sends warranty, returns, shipping terms, EMI/COD/UPI, specs and
  how-to questions to it and tells the model to name the source; sales, stock and prices stay
  on the number tools.
- Inbox suggested replies run the same search on the shopper's latest message (the open chat
  left out) and get a `STORE SEARCH` block in the prompt; the API now returns `sources` too.
- Admin: source chips under an Ask AI answer (best 3 hits, title, Knowledge base prefixed, past
  chat as "Past team reply"), and a "Based on" chip line under Inbox suggestions. Copy in
  `data/assistant.ts`, `data/inbox-conversations.ts` with Hindi.

## Where the code lives

- `packages/db/drizzle/0305_store_search.sql`: IMMUTABLE helpers `search_rich_text(jsonb)`,
  `search_doc(title, body)`, `product_search_doc(...)`, `article_search_doc(...)` and GIN
  expression indexes `product_search`, `page_search`, `article_search`,
  `inbox_knowledge_search`, `inbox_message_search` (partial: shopper text messages). No new
  columns or tables. The search code calls the very same expressions; change both together.
  Nested calls are schema-qualified (`public.`) because Postgres 17+ builds indexes with a
  safe search_path.
- `packages/core/src/store-search/search.ts` (`searchStore`), `snippet.ts` (best lines for the
  question, contact details hidden), `questions.ts` (30 test questions).
- `packages/api/src/services/ai/search-tool.ts` (the tool), wired in `assistant/assistant.ts`
  and `assistant/registry.ts`; prompt lines in `packages/ai/src/assistant/prompt.ts`.
- Inbox: `packages/core/src/inbox/assist.ts`, `packages/ai/src/inbox-assist.ts`,
  `packages/api/src/services/ai/inbox-assist.ts`,
  `apps/admin/src/components/inbox/conversations/suggested-replies.tsx`.

## Testing

- `packages/core/src/store-search/search.test.ts` (ranking, drafts and unpublished left out,
  store isolation, source shape, Agentic facts, past replies with contacts hidden, snippets),
  `packages/core/src/inbox/assist.test.ts`, `packages/ai/test/inbox-assist.test.ts`,
  `packages/api/test/ai-store-search.test.ts`, `apps/admin/src/lib/assistant-ui.test.ts`.
- `bun scripts/store-search-questions.ts [--store <slug>] [--json]`: runs the 30 questions
  against a store with no AI call and prints the top hits with PASS/MISS. On the local Waimers
  copy (no Knowledge base answers or chats locally) 24/30 pass; the misses are warranty and
  support questions whose answers live in the Knowledge base on live.

## Left out on purpose

- The shopper-facing Inbox AI agent (`inboxAiPack`) still uses its own title match; switching
  it to `searchStore` is a small follow-up if the owner wants it.
- Search by meaning (embeddings): only if the 30 questions on live data show word search misses.
- Hinglish and typos ("warrenty", "glasspad" vs "glass pad") are not matched by word search.

## Fixes after localhost test (18 Dec)

- The Waimers refund policy was hidden from the AI: the injection guard's "approve/run/call ...
  refund/discount" pattern matched "we approve the refund". Refunds and discounts now only count
  as an order when the verb is a command (sentence start or after "please", "now"...); tool,
  function, action and proposal keep the old rule (`packages/ai/src/guard-text.ts`).
- Ask AI source chips now sit in their own wrapping row under the answer, one line each with an
  ellipsis and the full title on hover (`assistant-answer.tsx`).
