import type { TemplateData, TemplateSection } from '@commerce/core/theme'

const sectionsOf = (data: TemplateData | null): TemplateSection[] => {
  if (!data) return []
  const zoned = Object.values(data.zones ?? {}).flatMap((z) =>
    Array.isArray(z) ? (z as TemplateSection[]) : [],
  )
  return [...data.content, ...zoned]
}

const parse = (json: string | undefined): TemplateData | null =>
  json ? (JSON.parse(json) as TemplateData) : null

/**
 * How many things differ between two copies of a template (both as `stableTemplateJson` writes
 * them): each section added, removed or edited counts once, the page's own settings once, and a
 * new order once.
 */
export function changeCount(savedJson: string | undefined, nowJson: string | undefined): number {
  if (savedJson === nowJson) return 0
  const saved = parse(savedJson)
  const now = parse(nowJson)
  const before = new Map(sectionsOf(saved).map((s) => [s.props.id, JSON.stringify(s)]))
  const after = sectionsOf(now)
  const ids = new Set(after.map((s) => s.props.id))
  const edited = after.filter((s) => before.get(s.props.id) !== JSON.stringify(s)).length
  const removed = [...before.keys()].filter((id) => !ids.has(id)).length
  const page = JSON.stringify(saved?.root ?? null) === JSON.stringify(now?.root ?? null) ? 0 : 1
  // Nothing edited yet different: the sections moved.
  return Math.max(1, edited + removed + page)
}
