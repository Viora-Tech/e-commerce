/** SOURCE OF TRUTH: store search tests — WHAT: `searchStore` finds products, policies, pages, blog posts, Knowledge base answers, Agentic facts and past team replies by their words, ranks the best answer first, gives every hit its source (kind, title, admin and storefront link), keeps drafts and other stores out and hides shopper contact details / WHY: Ask AI and Inbox AI quote these hits to the merchant and the shopper, so a wrong store's text or an unpublished draft must never come back. */
import {
  article,
  blog,
  createDb,
  inboxConversation,
  inboxKnowledge,
  inboxMessage,
  page,
  product,
  store,
  withStore,
} from '@commerce/db'
import { resetDb } from '@commerce/db/test'
import { afterAll, beforeEach, describe, expect, it } from 'vitest'
import { rankHits, type StoreSearchOptions, searchStore } from './search'
import { searchSnippet, wordMatches } from './snippet'

const owner = createDb(process.env.DATABASE_URL_OWNER as string)
const app = createDb(process.env.DATABASE_URL as string)

afterAll(async () => {
  await owner.$client.end()
  await app.$client.end()
})

beforeEach(async () => {
  await resetDb(owner)
})

let n = 0

const lexical = (...paragraphs: string[]) => ({
  root: {
    type: 'root',
    children: paragraphs.map((text) => ({
      type: 'paragraph',
      children: [{ type: 'text', text }],
    })),
  },
})

async function newStore(preferences: Record<string, unknown> = {}) {
  const [s] = await owner
    .insert(store)
    .values({ slug: `search-${++n}`, name: 'Key House', preferences })
    .returning()
  return s?.id as string
}

const search = (storeId: string, query: string, opts?: StoreSearchOptions) =>
  withStore(app, storeId, (tx) => searchStore({ storeId, tx }, query, opts))

async function seedShop(storeId: string) {
  await owner.insert(product).values([
    {
      storeId,
      handle: 'lamzu-maya',
      title: 'Lamzu Maya Wireless Mouse',
      vendor: 'Lamzu',
      productType: 'Mouse',
      status: 'active',
      description: lexical(
        'A light symmetrical mouse for claw grip.',
        'Weight: 45 grams. Polling rate up to 8000Hz with the dongle.',
        'Comes with one year warranty from Waimers.',
      ),
    },
    {
      storeId,
      handle: 'wooting-80he',
      title: 'Wooting 80HE Keyboard',
      vendor: 'Wooting',
      status: 'active',
      tags: ['hall effect', 'hot swappable'],
      description: '<p>Analog <b>Lekker</b> switches. Rapid trigger.</p>',
    },
    {
      storeId,
      handle: 'secret-mouse',
      title: 'Secret Draft Mouse',
      status: 'draft',
      description: lexical('Not out yet: warranty two years.'),
    },
  ])
  await owner.insert(page).values([
    {
      storeId,
      handle: 'refund-policy',
      title: 'Refund policy',
      data: {},
      publishedAt: new Date(),
      body: lexical(
        'Returns are accepted within 7 days of delivery if the item is unused.',
        'Opened mousepads cannot be returned for hygiene reasons.',
        'Refunds reach your bank in 5 to 7 working days.',
      ),
    },
    {
      storeId,
      handle: 'guide-pad',
      title: 'Mousepad buying guide',
      data: {},
      publishedAt: new Date(),
      body: lexical('Glass mousepads are fast and easy to clean with a microfibre cloth.'),
    },
    {
      storeId,
      handle: 'unpublished-faq',
      title: 'Draft FAQ',
      data: {},
      publishedAt: null,
      body: lexical('Warranty is lifetime on everything.'),
    },
  ])
  const [b] = await owner
    .insert(blog)
    .values({ storeId, title: 'News', handle: 'news' })
    .returning()
  await owner.insert(article).values([
    {
      storeId,
      blogId: b?.id as string,
      title: 'Why 8000Hz polling matters',
      handle: '8k-polling',
      status: 'published',
      publishedAt: new Date(),
      body: lexical('Higher polling rate lowers input delay on fast monitors.'),
    },
    {
      storeId,
      blogId: b?.id as string,
      title: 'Hidden draft post about polling',
      handle: 'draft',
      status: 'draft',
      body: lexical('Polling secrets.'),
    },
  ])
  await owner.insert(inboxKnowledge).values([
    {
      storeId,
      title: 'Warranty',
      answer: 'All mice and keyboards carry a one year warranty against manufacturing defects.',
    },
    { storeId, title: 'Old answer', answer: 'Warranty is six months.', published: false },
  ])
}

describe('searchStore', () => {
  it('finds a store answer by its words and gives each hit its source', async () => {
    const storeId = await newStore()
    await seedShop(storeId)
    const hits = await search(storeId, 'What is the warranty on mice?')
    expect(hits[0]).toMatchObject({
      kind: 'knowledge',
      title: 'Warranty',
      adminPath: '/sales-channels/inbox/knowledge',
      storePath: null,
      handle: null,
    })
    const mouse = hits.find((h) => h.kind === 'product')
    expect(mouse).toMatchObject({
      title: 'Lamzu Maya Wireless Mouse',
      handle: 'lamzu-maya',
      storePath: '/products/lamzu-maya',
    })
    expect(mouse?.adminPath).toMatch(/^\/products\/[0-9a-f-]{36}$/)
    // The snippet is the line that answers, not the opening line.
    expect(mouse?.text).toContain('one year warranty')
    for (const h of hits) {
      expect(typeof h.score).toBe('number')
      expect(h.text.length).toBeLessThanOrEqual(600)
    }
  })

  it('never returns drafts, unpublished pages, hidden posts or unpublished answers', async () => {
    const storeId = await newStore()
    await seedShop(storeId)
    const hits = await search(storeId, 'warranty polling lifetime secrets two years', {
      limit: 20,
      perKind: 20,
    })
    const titles = hits.map((h) => h.title)
    expect(titles).not.toContain('Secret Draft Mouse')
    expect(titles).not.toContain('Draft FAQ')
    expect(titles).not.toContain('Hidden draft post about polling')
    expect(titles).not.toContain('Old answer')
  })

  it('tells policies from pages and links each to its own admin page', async () => {
    const storeId = await newStore()
    await seedShop(storeId)
    const returns = await search(storeId, 'can I return an opened mousepad')
    const policy = returns.find((h) => h.kind === 'policy')
    expect(policy).toMatchObject({
      title: 'Refund policy',
      adminPath: '/settings/policies/refund-policy',
      storePath: '/policies/refund-policy',
    })
    expect(policy?.text).toContain('Opened mousepads cannot be returned')
    const clean = await search(storeId, 'how to clean a glass mousepad')
    const guide = clean.find((h) => h.kind === 'page')
    expect(guide).toMatchObject({ title: 'Mousepad buying guide', storePath: '/pages/guide-pad' })
    expect(guide?.adminPath).toMatch(/^\/online-store\/pages\//)
  })

  it('reads legacy HTML descriptions, tags and blog posts', async () => {
    const storeId = await newStore()
    await seedShop(storeId)
    const swap = await search(storeId, 'is the wooting hot swappable')
    expect(swap[0]).toMatchObject({ kind: 'product', handle: 'wooting-80he' })
    const lekker = await search(storeId, 'lekker switches')
    expect(lekker[0]?.text).toContain('Lekker')
    expect(lekker[0]?.text).not.toContain('<b>')
    const posts = await search(storeId, 'polling rate', { kinds: ['article'] })
    expect(posts).toHaveLength(1)
    expect(posts[0]).toMatchObject({ kind: 'article', storePath: '/blogs/news/8k-polling' })
  })

  it('ranks the text with more of the question words first, and title words above body words', async () => {
    const storeId = await newStore()
    await owner.insert(inboxKnowledge).values([
      {
        storeId,
        title: 'Delivery',
        answer: 'Orders ship in 2 days. Cash on delivery is available.',
      },
      { storeId, title: 'Cash on delivery', answer: 'Available on orders under 20,000 rupees.' },
      { storeId, title: 'Gift wrap', answer: 'We can add a note to any order.' },
    ])
    const hits = await search(storeId, 'is cash on delivery available')
    expect(hits.map((h) => h.title)).toEqual(['Cash on delivery', 'Delivery'])
    expect(hits[0]?.score).toBeGreaterThan(hits[1]?.score ?? 1)
  })

  it('finds published Agentic sales facts', async () => {
    const storeId = await newStore({
      agentKnowledge: {
        scannedAt: null,
        facts: {
          payments: { text: 'UPI, cards, EMI and cash on delivery.', published: true },
          shipping: { text: 'Ships across India in 3 to 5 days.', published: false },
        },
      },
    })
    const hits = await search(storeId, 'do you have EMI?')
    expect(hits).toHaveLength(1)
    expect(hits[0]).toMatchObject({
      kind: 'knowledge',
      id: 'fact:0',
      text: 'UPI, cards, EMI and cash on delivery.',
      adminPath: '/sales-channels/agentic/knowledge',
    })
    expect(await search(storeId, 'ships across India')).toEqual([])
  })

  it('pairs a past shopper question with the team reply, hides contacts and skips the open chat', async () => {
    const storeId = await newStore()
    const [a, b] = await owner
      .insert(inboxConversation)
      .values([{ storeId }, { storeId }])
      .returning()
    const at = (s: number) => new Date(Date.UTC(2026, 11, 1, 10, 0, s))
    await owner.insert(inboxMessage).values([
      {
        storeId,
        conversationId: a?.id as string,
        sender: 'shopper',
        body: 'My mouse has a double click problem, call me on 98765 43210',
        createdAt: at(1),
      },
      {
        storeId,
        conversationId: a?.id as string,
        sender: 'ai',
        body: 'An AI guess about double click.',
        createdAt: at(2),
      },
      {
        storeId,
        conversationId: a?.id as string,
        sender: 'staff',
        body: 'Sorry! Double click is covered, mail us at help@waimers.in for a replacement.',
        createdAt: at(3),
      },
      {
        storeId,
        conversationId: b?.id as string,
        sender: 'shopper',
        body: 'double click again',
        createdAt: at(4),
      },
    ])
    const hits = await search(storeId, 'double click issue', { kinds: ['reply'] })
    expect(hits).toHaveLength(1)
    expect(hits[0]).toMatchObject({
      kind: 'reply',
      id: a?.id,
      adminPath: `/sales-channels/inbox/conversations?id=${a?.id}`,
      storePath: null,
    })
    expect(hits[0]?.title).toContain('[number hidden]')
    expect(hits[0]?.text).toContain('[email hidden]')
    expect(hits[0]?.text).toContain('Double click is covered')
    const skipped = await search(storeId, 'double click issue', {
      kinds: ['reply'],
      excludeConversationId: a?.id,
    })
    expect(skipped).toEqual([])
  })

  it("never returns another store's text", async () => {
    const mine = await newStore()
    const theirs = await newStore({
      agentKnowledge: {
        scannedAt: null,
        facts: { returns: { text: 'Returns within 30 days, zebra policy.', published: true } },
      },
    })
    await seedShop(theirs)
    await owner.insert(inboxKnowledge).values({ storeId: theirs, title: 'Zebra', answer: 'zebra' })
    const [c] = await owner.insert(inboxConversation).values({ storeId: theirs }).returning()
    await owner.insert(inboxMessage).values([
      {
        storeId: theirs,
        conversationId: c?.id as string,
        sender: 'shopper',
        body: 'zebra warranty?',
      },
      { storeId: theirs, conversationId: c?.id as string, sender: 'staff', body: 'zebra yes' },
    ])
    expect(await search(mine, 'zebra warranty mouse refund polling lekker', { limit: 20 })).toEqual(
      [],
    )
    expect((await search(theirs, 'zebra warranty', { limit: 20 })).length).toBeGreaterThan(0)
  })

  it('finds nothing for an empty question or one with only stop words', async () => {
    const storeId = await newStore()
    await seedShop(storeId)
    expect(await search(storeId, '   ')).toEqual([])
    expect(await search(storeId, 'what is it?')).toEqual([])
  })
})

describe('rankHits', () => {
  it('keeps at most perKind of one kind and limit overall, best weighted score first', () => {
    const hits = [
      { kind: 'product' as const, score: 0.9 },
      { kind: 'product' as const, score: 0.8 },
      { kind: 'product' as const, score: 0.7 },
      { kind: 'knowledge' as const, score: 0.75 },
      { kind: 'policy' as const, score: 0.1 },
    ]
    const out = rankHits(hits, 3, 2)
    expect(out.map((h) => h.kind)).toEqual(['knowledge', 'product', 'product'])
  })
})

describe('searchSnippet', () => {
  it('quotes the lines with the most question words, in their own order', () => {
    const text =
      'Intro line.\nShips in two days.\nWarranty: one year.\nWarranty claims by email within a year.'
    expect(searchSnippet(text, ['warranti', 'year'])).toBe(
      'Warranty: one year. Warranty claims by email within a year.',
    )
    expect(searchSnippet(text, ['ship', 'warranti'], 60)).toBe(
      'Ships in two days. Warranty: one year.',
    )
  })

  it('falls back to the opening of the text and stays within the limit', () => {
    expect(searchSnippet('Nothing relevant here at all.', ['zebra'])).toBe(
      'Nothing relevant here at all.',
    )
    expect(searchSnippet('word '.repeat(300), ['word']).length).toBeLessThanOrEqual(480)
    expect(searchSnippet('', ['a'])).toBe('')
  })

  it('matches English stems against the words of the text', () => {
    expect(wordMatches('warranty', 'warranti')).toBe(true)
    expect(wordMatches('mouse', 'mous')).toBe(true)
    expect(wordMatches('policy', 'polici')).toBe(true)
    expect(wordMatches('emi', 'emi')).toBe(true)
    expect(wordMatches('email', 'emi')).toBe(false)
  })
})
