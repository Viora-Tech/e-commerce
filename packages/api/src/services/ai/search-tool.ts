/**
 * Ask AI's `storeSearch` tool (READ-ONLY): one word search over the store's own text
 * (`searchStore` in core: product descriptions, policies, pages, blog posts, the Knowledge base
 * and, for a member who may read the Inbox, past team replies). Like the other tools it opens
 * its own `withStore` for the engine's runtime store, returns labelled `facts` the model quotes,
 * and passes store text through `guardData`. Each hit also comes back as a `source` (kind,
 * title, admin link) for the chips under the answer. Sales, stock and prices are never answered
 * from here; the prompt sends those to the number tools.
 */
import { defineAiTool, guardData } from '@commerce/ai'
import { STORE_SEARCH_KINDS, type StoreSearchKind, searchStore } from '@commerce/core'
import { z } from 'zod'
import { type Fact, read, type ToolEnv } from './store-tools'

/** One hit as the admin shows it: a chip with the title that opens `href` in the admin. */
export type SearchSource = { kind: StoreSearchKind; title: string; href: string }

/** How each kind reads in a fact label, so the model can name its source. */
const KIND_LABEL: Record<StoreSearchKind, string> = {
  product: 'Product page',
  policy: 'Policy',
  page: 'Page',
  article: 'Blog post',
  knowledge: 'Knowledge base',
  reply: 'Past team reply',
}

const SearchInput = z.object({
  query: z
    .string()
    .trim()
    .min(2)
    .max(200)
    .describe(
      'The key words of the question, e.g. "warranty mouse", "return opened mousepad", "EMI", "Wooting 80HE hot swap".',
    ),
  kinds: z
    .array(z.enum(STORE_SEARCH_KINDS))
    .optional()
    .describe('Only these kinds of store text; leave out to search all.'),
})

type SearchOutput = { facts: Fact[]; sources: SearchSource[] }

export function searchTools(env: ToolEnv, opts: { readInbox: boolean }) {
  return {
    storeSearch: defineAiTool({
      description:
        "Search the store's own words: product descriptions and specs, policies (returns, shipping, privacy, terms), pages, blog posts, the Knowledge base and the team's past chat replies. Use it for warranty, returns, shipping terms, payment options (EMI, COD, UPI), product features and how-to questions. Each fact is labelled with its source. Never use it for sales, orders, stock or prices.",
      input: SearchInput,
      risk: 'read',
      run: (input: z.infer<typeof SearchInput>, runtime) =>
        read(env, runtime, async (tx): Promise<SearchOutput> => {
          const allowed = (input.kinds ?? STORE_SEARCH_KINDS).filter(
            (k) => k !== 'reply' || opts.readInbox,
          )
          const hits = await searchStore({ storeId: runtime.storeId, tx }, input.query, {
            kinds: allowed,
            limit: 8,
          })
          if (hits.length === 0) {
            return {
              facts: [{ label: 'Store search', value: `nothing found for "${input.query}"` }],
              sources: [],
            }
          }
          const guard = (text: string, max: number) => {
            const g = guardData(text, max)
            if (g.flagged && env.taint) env.taint.flagged = true
            return g.text
          }
          return {
            facts: hits.map((h) => {
              const title = guard(h.title, 160)
              const handle = h.handle ? ` [handle ${h.handle}]` : ''
              const label =
                h.kind === 'reply'
                  ? `${KIND_LABEL.reply} (shopper asked: ${title})`
                  : `${KIND_LABEL[h.kind]}: ${title}${handle}`
              return { label, value: guard(h.text, 600) }
            }),
            sources: hits.map((h) => ({
              kind: h.kind,
              title: guard(h.title, 80),
              href: h.adminPath,
            })),
          }
        }),
    }),
  }
}
