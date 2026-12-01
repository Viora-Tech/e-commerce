/** SOURCE OF TRUTH: Inbox agent training tests — WHAT: practice questions name a product and wrap, picks are capped oldest-first, the Training counts and level, which picks the agent reads, and that settings keep training out of a settings save / WHY: a pick must shape later answers and a settings form must never wipe the picks. */

import { inboxAgentContent } from '@commerce/ai'
import { describe, expect, it } from 'vitest'
import { InboxSettingsPatchSchema, parseInboxSettings } from './settings'
import {
  addTrainingExample,
  INBOX_TRAINING_MAX,
  INBOX_TRAINING_QUESTIONS,
  type InboxTrainingExample,
  parseInboxTraining,
  pickExamples,
  trainingProgress,
  trainingQuestion,
} from './training'

const ex = (
  question: string,
  category: InboxTrainingExample['category'] = 'support',
): InboxTrainingExample => ({
  category,
  question,
  answer: `Answer to ${question}`,
  source: 'a',
  at: '2026-12-01T00:00:00.000Z',
})

describe('trainingQuestion', () => {
  it('puts the product in and wraps past the last question', () => {
    const first = trainingQuestion('support', 0, 'Summit 12 Vest')
    expect(first).toContain('Summit 12 Vest')
    const n = INBOX_TRAINING_QUESTIONS.support.length
    expect(trainingQuestion('support', n, 'Summit 12 Vest')).toBe(first)
  })

  it('says "product" when the store has none', () => {
    expect(trainingQuestion('sales', 0, null)).not.toContain('{product}')
  })
})

describe('addTrainingExample', () => {
  it('keeps the newest picks up to the cap', () => {
    let list: InboxTrainingExample[] = []
    for (let i = 0; i < INBOX_TRAINING_MAX + 3; i++) list = addTrainingExample(list, ex(`q${i}`))
    expect(list).toHaveLength(INBOX_TRAINING_MAX)
    expect(list[0]?.question).toBe('q3')
  })
})

describe('trainingProgress', () => {
  it('counts per category and moves a level every ten picks', () => {
    const list = [
      ...Array.from({ length: 9 }, (_, i) => ex(`s${i}`, 'sales')),
      ex('p', 'store_policies'),
      ex('h', 'support'),
    ]
    const p = trainingProgress(list)
    expect(p.counts).toEqual({ support: 1, store_policies: 1, sales: 9 })
    expect(p.level).toBe(2)
    expect(p.intoLevel).toBe(1)
    expect(trainingProgress([]).level).toBe(1)
  })
})

describe('pickExamples', () => {
  it('prefers picks whose question shares words, then the newest', () => {
    const list = [
      ex('Do you offer cash on delivery?'),
      ex('How long does delivery take?'),
      ex('Is the vest in stock?'),
    ]
    const picked = pickExamples(list, 'Is cash on delivery available?', 2)
    expect(picked.map((e) => e.question)).toEqual([
      'Do you offer cash on delivery?',
      'How long does delivery take?',
    ])
  })
})

describe('settings', () => {
  it('reads a broken training list as empty and keeps the rest', () => {
    const s = parseInboxSettings({ greeting: 'Hi', training: { examples: 'nope' } })
    expect(s.greeting).toBe('Hi')
    expect(s.training.examples).toEqual([])
    expect(parseInboxTraining(undefined).examples).toEqual([])
  })

  it('never takes training from a settings save', () => {
    const patch = InboxSettingsPatchSchema.parse({
      greeting: 'Hi',
      training: { examples: [ex('q')] },
    })
    expect('training' in patch).toBe(false)
  })
})

describe('the agent prompt', () => {
  it('carries the picked replies as PREFERRED REPLIES', () => {
    const [content] = inboxAgentContent({
      knowledge: '',
      answers: [],
      voice: 'Calm and practical.',
      policies: [],
      products: [],
      orders: null,
      pastAnswers: [],
      examples: [{ question: 'Do you ship to Pune?', answer: 'Yes, in 3 days.' }],
      thread: [{ from: 'shopper', text: 'Do you ship to Delhi?' }],
    })
    const text = content?.type === 'text' ? content.text : ''
    expect(text).toContain('PREFERRED REPLIES')
    expect(text).toContain('Yes, in 3 days.')
  })
})
