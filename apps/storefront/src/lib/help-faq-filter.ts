/**
 * The FAQ tab's search and topic filter, run in the browser as the shopper types. Kept apart from
 * `help-faq.ts` so the page's JavaScript does not carry the starter copy.
 */

export type FaqItem = { id: string; topic: string | null; question: string; answer: string }

const fold = (s: string) => s.toLocaleLowerCase().normalize('NFKD').replace(/\s+/g, ' ')

/**
 * Questions on `topic` (null: all) whose question or answer holds every word typed, in any
 * order and case, so "cod fee" finds "Any cash on delivery fee" only if both words are there.
 */
export function filterFaqs(
  items: readonly FaqItem[],
  query: string,
  topic: string | null,
): FaqItem[] {
  const words = fold(query).split(' ').filter(Boolean)
  return items.filter((i) => {
    if (topic && i.topic !== topic) return false
    if (words.length === 0) return true
    const hay = fold(`${i.question} ${i.answer} ${i.topic ?? ''}`)
    return words.every((w) => hay.includes(w))
  })
}
