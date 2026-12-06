/**
 * SOURCE OF TRUTH KEYWORDS: version summary, versionChanges, what a save changed
 * WHAT:  What one saved version of a template changed against the version before it: the
 *        sections added, removed and edited, by section type (ids tell the same section apart).
 * WHY:   Version history shows a short line per save ("Edited Category panels, added Image with
 *        text"), Framer style; the editor turns the types into the names Layers shows.
 */
import type { TemplateData, TemplateSection } from './templates-data'

/** Section types a version added, removed and edited, each type once, in page order. */
export type VersionChanges = { added: string[]; removed: string[]; edited: string[] }

export const NO_CHANGES: VersionChanges = { added: [], removed: [], edited: [] }

/** Every section of a template: its own, then any in nested zones (blocks are part of them). */
function sectionsOf(data: TemplateData | null): TemplateSection[] {
  if (!data) return []
  const zoned = Object.values(data.zones ?? {}).flatMap((z) =>
    Array.isArray(z) ? (z as TemplateSection[]) : [],
  )
  return [...data.content, ...zoned]
}

const stable = (value: unknown): string =>
  JSON.stringify(value, (_key, v) =>
    v && typeof v === 'object' && !Array.isArray(v)
      ? Object.fromEntries(Object.entries(v).sort(([a], [b]) => a.localeCompare(b)))
      : v,
  )

const pushOnce = (list: string[], type: string) => {
  if (!list.includes(type)) list.push(type)
}

/**
 * What `newer` changed against `older` (null: the first version of that template, where every
 * section counts as added).
 */
export function versionChanges(older: TemplateData | null, newer: TemplateData): VersionChanges {
  const before = new Map(sectionsOf(older).map((s) => [s.props.id, s]))
  const after = sectionsOf(newer)
  const out: VersionChanges = { added: [], removed: [], edited: [] }
  for (const s of after) {
    const was = before.get(s.props.id)
    if (!was) pushOnce(out.added, s.type)
    else if (stable(was.props) !== stable(s.props)) pushOnce(out.edited, s.type)
  }
  const kept = new Set(after.map((s) => s.props.id))
  for (const [id, s] of before) if (!kept.has(id)) pushOnce(out.removed, s.type)
  // The page's own settings (title, SEO) changed: say so as an edit of the page.
  if (older && stable(older.root.props ?? {}) !== stable(newer.root.props ?? {}))
    pushOnce(out.edited, 'Page')
  return out
}

/** Several templates' changes as one (a save that touched the header and the home page). */
export function mergeChanges(list: readonly VersionChanges[]): VersionChanges {
  const out: VersionChanges = { added: [], removed: [], edited: [] }
  for (const c of list) {
    for (const t of c.added) pushOnce(out.added, t)
    for (const t of c.removed) pushOnce(out.removed, t)
    for (const t of c.edited) pushOnce(out.edited, t)
  }
  return out
}
