/**
 * Which of a page's sections need the section files (`packages/blocks/src/styles/sections.css`:
 * hero carousel, drop reveal, social wall, the section library...). Our own themes always have
 * them. An imported theme's page has them only when it shows one of our sections other than the
 * ones below: their class names are also a Shopify theme's, whose own look must win.
 */
const WITHOUT_SECTION_FILES = new Set([
  'LiquidSection',
  'RecentlyViewed',
  'MainProduct',
  'MainCollection',
  'MainSearch',
  'MainPage',
  'MainAccount',
  'MainLogin',
  'MainNotFound',
  'MainCart',
  'MainBlog',
  'MainArticle',
])

/** Whether a page whose top-level sections are these types needs the section files. */
export function needsSectionFiles(types: Iterable<string>): boolean {
  for (const type of types) if (!WITHOUT_SECTION_FILES.has(type)) return true
  return false
}

/** A section or block as a theme saves it. */
type Saved = { type: string; props: Record<string, unknown> }

const isSaved = (value: object): value is Saved => {
  const { type, props } = value as Partial<Saved>
  return typeof type === 'string' && typeof props === 'object' && props !== null
}

/**
 * Every section and block type in saved theme content, nested ones too. `defaultsOf` gives a
 * type's starting settings, which are drawn where nothing is saved (`renderBlock`) and may hold
 * blocks of their own.
 */
export function typesIn(
  content: unknown,
  defaultsOf: (type: string) => Record<string, unknown> | undefined,
): Set<string> {
  const types = new Set<string>()
  const walk = (value: unknown, depth: number) => {
    if (typeof value !== 'object' || value === null || depth > 60) return
    if (Array.isArray(value)) {
      for (const item of value) walk(item, depth + 1)
      return
    }
    if (isSaved(value)) {
      types.add(value.type)
      walk({ ...defaultsOf(value.type), ...value.props }, depth + 1)
      return
    }
    for (const item of Object.values(value)) walk(item, depth + 1)
  }
  walk(content, 0)
  return types
}

/**
 * What an imported theme's sections in saved content bring: the names of its section and theme
 * block files, and every text setting, as a theme may print one as a class (`class="{{ align }}"`).
 */
export function liquidIn(content: unknown): { names: Set<string>; settings: string } {
  const names = new Set<string>()
  const settings: string[] = []
  const walk = (value: unknown, inside: boolean) => {
    if (typeof value !== 'object' || value === null) return
    const record = value as Record<string, unknown>
    const liquid = inside || record.type === 'LiquidSection'
    if (liquid)
      for (const key of ['type', 'sectionType'])
        if (typeof record[key] === 'string') names.add(record[key])
    for (const item of Object.values(record)) {
      if (liquid && typeof item === 'string') settings.push(item)
      walk(item, liquid)
    }
  }
  walk(content, false)
  return { names, settings: settings.join('\n') }
}
