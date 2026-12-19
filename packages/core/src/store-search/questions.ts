/** SOURCE OF TRUTH: store search test questions — WHAT: `STORE_SEARCH_QUESTIONS`, about 30 questions a gaming gear shop (Waimers: mice, keyboards, mousepads) gets every day, each with the kinds of store text that should answer it / WHY: the plan was to try word search on real questions first and only add search by meaning if these show it misses; `scripts/store-search-questions.ts` runs them against a local store and Ask AI can be asked the same words. */
import type { StoreSearchKind } from './search'

export type StoreSearchQuestion = {
  question: string
  /** Store text that should answer it: at least one hit of one of these kinds is a pass. */
  expect: readonly StoreSearchKind[]
  /** What the question is about, for grouping the results. */
  topic: 'warranty' | 'shipping' | 'returns' | 'payments' | 'specs' | 'store' | 'care'
}

export const STORE_SEARCH_QUESTIONS: readonly StoreSearchQuestion[] = [
  // Warranty
  {
    topic: 'warranty',
    question: 'What is the warranty on your mice?',
    expect: ['knowledge', 'policy', 'product'],
  },
  {
    topic: 'warranty',
    question: 'My keyboard switch stopped working, is it covered under warranty?',
    expect: ['knowledge', 'policy', 'reply'],
  },
  {
    topic: 'warranty',
    question: 'How do I claim warranty for a faulty mouse?',
    expect: ['knowledge', 'policy', 'page'],
  },
  {
    topic: 'warranty',
    question: 'Do Wooting keyboards come with Indian warranty?',
    expect: ['knowledge', 'product', 'policy'],
  },
  {
    topic: 'warranty',
    question: 'Double click issue on my mouse, what should I do?',
    expect: ['knowledge', 'reply', 'policy'],
  },
  // Shipping
  {
    topic: 'shipping',
    question: 'How many days does delivery take to Bangalore?',
    expect: ['policy', 'knowledge'],
  },
  { topic: 'shipping', question: 'Do you offer free shipping?', expect: ['policy', 'knowledge'] },
  {
    topic: 'shipping',
    question: 'Which courier do you use for shipping?',
    expect: ['policy', 'knowledge', 'reply'],
  },
  {
    topic: 'shipping',
    question: 'Do you ship internationally outside India?',
    expect: ['policy', 'knowledge'],
  },
  {
    topic: 'shipping',
    question: 'How can I track my order?',
    expect: ['page', 'policy', 'knowledge'],
  },
  {
    topic: 'shipping',
    question: 'When will pre-order items be dispatched?',
    expect: ['page', 'product', 'article', 'knowledge'],
  },
  // Returns
  { topic: 'returns', question: 'What is your return policy?', expect: ['policy', 'knowledge'] },
  {
    topic: 'returns',
    question: 'Can I return a mousepad if I opened it?',
    expect: ['policy', 'knowledge'],
  },
  {
    topic: 'returns',
    question: 'How long does a refund take after return?',
    expect: ['policy', 'knowledge'],
  },
  {
    topic: 'returns',
    question: 'I received a damaged product, can I get a replacement?',
    expect: ['policy', 'knowledge', 'reply'],
  },
  {
    topic: 'returns',
    question: 'Can I exchange my mouse for a different size?',
    expect: ['policy', 'knowledge'],
  },
  // Payments
  {
    topic: 'payments',
    question: 'Is cash on delivery available?',
    expect: ['policy', 'knowledge'],
  },
  {
    topic: 'payments',
    question: 'Do you have EMI options?',
    expect: ['knowledge', 'policy', 'page'],
  },
  { topic: 'payments', question: 'Can I pay with UPI?', expect: ['knowledge', 'policy'] },
  {
    topic: 'payments',
    question: 'Do you give a GST invoice for business purchases?',
    expect: ['knowledge', 'policy', 'page'],
  },
  // Product specs
  { topic: 'specs', question: 'How much does the Lamzu Maya weigh?', expect: ['product'] },
  {
    topic: 'specs',
    question: 'Which mice support 8000Hz polling rate?',
    expect: ['product', 'article'],
  },
  { topic: 'specs', question: 'Is the Wooting 80HE hot swappable?', expect: ['product'] },
  {
    topic: 'specs',
    question: 'What is the difference between a glass mousepad and a cloth pad?',
    expect: ['page', 'article', 'product'],
  },
  {
    topic: 'specs',
    question: 'Which mouse is best for small hands and claw grip?',
    expect: ['page', 'article', 'product'],
  },
  { topic: 'specs', question: 'Do you sell wireless keyboards?', expect: ['product'] },
  { topic: 'specs', question: 'What size is the Artisan Zero mousepad?', expect: ['product'] },
  // Store
  {
    topic: 'store',
    question: 'Where is Waimers located?',
    expect: ['page', 'knowledge', 'policy'],
  },
  {
    topic: 'store',
    question: 'How do I contact customer support?',
    expect: ['policy', 'page', 'knowledge'],
  },
  // Care
  {
    topic: 'care',
    question: 'How do I clean my glass mousepad?',
    expect: ['product', 'article', 'page', 'knowledge'],
  },
]
