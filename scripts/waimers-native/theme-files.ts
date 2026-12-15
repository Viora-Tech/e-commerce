/** What a conversion reads from a theme's own files: its words, colour schemes and settings. */
import { type StoreTx, themeFile, themeImport } from '@commerce/db'
import { and, eq } from 'drizzle-orm'
import type { ThemeFiles } from './convert/kit'

type Current = Record<string, unknown> & {
  color_schemes?: Record<string, { settings: Record<string, string> }>
}

export async function readThemeFiles(tx: StoreTx, themeId: string): Promise<ThemeFiles> {
  const read = async (path: string) => {
    const [row] = await tx
      .select({ body: themeFile.body })
      .from(themeFile)
      .where(and(eq(themeFile.themeId, themeId), eq(themeFile.path, path)))
    // Shopify JSON files may open with a /* … */ banner.
    return row?.body
      ? (JSON.parse(row.body.replace(/^\s*\/\*[\s\S]*?\*\//, '')) as Record<string, unknown>)
      : {}
  }
  const locale = await read('locales/en.default.json')
  const data = await read('config/settings_data.json')
  const current = ((typeof data.current === 'string'
    ? (data.presets as Record<string, unknown>)?.[data.current]
    : data.current) ?? {}) as Current
  const schemes = Object.fromEntries(
    Object.entries(current.color_schemes ?? {}).map(([id, s]) => [id, s.settings]),
  )
  // The values the store draws with: pictures already point at their copies in Files.
  const [record] = await tx
    .select({ settings: themeImport.settings })
    .from(themeImport)
    .where(eq(themeImport.themeId, themeId))
  return { themeId, locale, schemes, settings: { ...current, ...record?.settings } }
}
