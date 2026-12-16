/**
 * The right panel's sections (Shopify Horizon's block settings): fields that name a `section`
 * (the Blocks theme's) are drawn under its small bold title, one run per title where it first comes
 * up; fields without one form a run with no title, so every other section looks as before. Pure.
 */
export type FieldRun<T> = { title: string | null; items: T[] }

export function sectionRuns<T>(items: T[], titleOf: (item: T) => string | null): FieldRun<T>[] {
  const runs: FieldRun<T>[] = []
  for (const item of items) {
    const title = titleOf(item)
    const run = title ? runs.find((r) => r.title === title) : runs.at(-1)
    if (run && run.title === title) run.items.push(item)
    else runs.push({ title, items: [item] })
  }
  return runs
}

/** A field's section title, when it names one. */
export function sectionOf(field: unknown): string | null {
  const section = (field as { section?: unknown } | null | undefined)?.section
  return typeof section === 'string' && section ? section : null
}
