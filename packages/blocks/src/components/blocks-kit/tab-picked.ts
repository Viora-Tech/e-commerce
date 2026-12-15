/**
 * The message a Tabs group sends when a shopper picks a tab, for the Tabs heading in the same
 * section: both are blocks of their own (either can be moved or left out), so they meet on the
 * section's element instead of through props. Pure.
 */
export const TAB_PICKED_EVENT = 'commerce:tab-picked'
export type TabPicked = { labels: string[]; from: number; to: number }

/** The section both blocks sit in. */
export const tabScope = (el: Element | null): Element | null =>
  el?.closest('[data-slot="kit-section"]') ?? null

/** The names a heading passes on its way from one tab to another, the two ends included. */
export function namesBetween({ labels, from, to }: TabPicked): string[] {
  const step = to >= from ? 1 : -1
  return Array.from(
    { length: Math.abs(to - from) + 1 },
    (_, i) => labels[from + i * step] ?? '',
  ).filter(Boolean)
}
