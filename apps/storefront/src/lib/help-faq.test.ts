/** SOURCE OF TRUTH: Help page questions — WHAT: the starter FAQ follows the shop's settings, a merchant's FAQ entries replace it, search needs every word / WHY: an answer that promises returns or EMI the shop has switched off misleads shoppers */
import { describe, expect, it } from 'vitest'
import { helpContent } from '@/data/help'
import {
  cutoffWords,
  dispatchDays,
  faqFromEntries,
  faqTopics,
  type HelpFacts,
  helpWords,
  starterFaqs,
} from './help-faq'
import { filterFaqs } from './help-faq-filter'

const FACTS: HelpFacts = {
  cutoff: '14:00',
  workingDays: [1, 2, 3, 4, 5, 6],
  transit: { min: 3, max: 6 },
  cod: { on: true, limit: null },
  emi: false,
  returns: { open: true, windowDays: 7 },
  warranty: { on: true, length: 12, unit: 'months' },
  cancel: false,
  changeAddress: false,
}

const answer = (facts: HelpFacts, id: string) =>
  starterFaqs(facts, helpContent).find((i) => i.id === id)?.answer ?? null

describe('starterFaqs', () => {
  it('writes dispatch, transit and warranty from the settings', () => {
    expect(answer(FACTS, 'ship')).toContain('before 2 pm on a working day (Monday to Saturday)')
    expect(answer(FACTS, 'transit')).toContain('3 to 6 days')
    expect(answer(FACTS, 'warranty')).toContain('1 year warranty')
  })

  it('says to contact the shop when returns are off', () => {
    expect(answer({ ...FACTS, returns: { open: false, windowDays: 7 } }, 'returns')).toBe(
      helpContent.starter.returns.off,
    )
    expect(answer(FACTS, 'returns')).toContain('within 7 days of delivery')
  })

  it('asks EMI and warranty only when the shop has them on', () => {
    const ids = (f: HelpFacts) => starterFaqs(f, helpContent).map((i) => i.id)
    expect(ids(FACTS)).not.toContain('emi')
    expect(ids({ ...FACTS, emi: true })).toContain('emi')
    const off = ids({ ...FACTS, warranty: { ...FACTS.warranty, on: false } })
    expect(off).not.toContain('warranty')
    expect(off).not.toContain('claim')
  })

  it('points at the order page only when shoppers can cancel themselves', () => {
    expect(answer(FACTS, 'cancel')).toContain('Message us')
    expect(answer({ ...FACTS, cancel: true }, 'cancel')).toContain('tap Cancel order')
  })

  it('names the cash on delivery limit, or says it is off', () => {
    expect(answer({ ...FACTS, cod: { on: true, limit: '₹20,000' } }, 'cod')).toContain(
      'orders up to ₹20,000',
    )
    expect(answer({ ...FACTS, cod: { on: false, limit: null } }, 'cod')).toBe(
      helpContent.starter.cod.off,
    )
  })

  it('has no dashes in any answer', () => {
    const all = starterFaqs({ ...FACTS, emi: true, cancel: true }, helpContent)
    expect(all.length).toBeGreaterThanOrEqual(8)
    for (const i of all) expect(`${i.question} ${i.answer}`).not.toMatch(/[–—]/)
  })

  it('reads Hindi when the market is Hindi', () => {
    expect(starterFaqs(FACTS, helpWords('hi'))[0]?.question).toBe('मैं अपना ऑर्डर कैसे ट्रैक करूं?')
  })
})

describe('words', () => {
  it('names a run of days as a range and others as a list', () => {
    expect(dispatchDays([1, 2, 3, 4, 5], helpContent.words)).toBe('Monday to Friday')
    expect(dispatchDays([1, 4], helpContent.words)).toBe('Monday and Thursday')
  })

  it('reads the cutoff as a clock time', () => {
    expect(cutoffWords('9:30', helpContent.words)).toBe('9:30 am')
    expect(cutoffWords('12:00', helpContent.words)).toBe('12 pm')
    expect(cutoffWords('bad', helpContent.words)).toBe('2 pm')
  })
})

describe('faqFromEntries', () => {
  it('keeps entries with a question and an answer, and their topics in order', () => {
    const items = faqFromEntries([
      { id: 'a', fields: { question: ' Ship abroad? ', answer: 'Yes.', topic: 'Delivery' } },
      { id: 'b', fields: { question: 'No answer', answer: '' } },
      { id: 'c', fields: { question: 'COD?', answer: 'Yes.', topic: null } },
    ])
    expect(items).toEqual([
      { id: 'a', topic: 'Delivery', question: 'Ship abroad?', answer: 'Yes.' },
      { id: 'c', topic: null, question: 'COD?', answer: 'Yes.' },
    ])
    expect(faqTopics(items)).toEqual(['Delivery'])
  })
})

describe('filterFaqs', () => {
  const items = starterFaqs(FACTS, helpContent)

  it('needs every word typed, in any order and case', () => {
    expect(filterFaqs(items, 'FEE cash', null).map((i) => i.id)).toEqual(['cod'])
    expect(filterFaqs(items, 'cash zebra', null)).toEqual([])
  })

  it('keeps one topic', () => {
    const ids = filterFaqs(items, '', helpContent.topics.orders).map((i) => i.id)
    expect(ids).toEqual(['track', 'cancel', 'address'])
  })
})
