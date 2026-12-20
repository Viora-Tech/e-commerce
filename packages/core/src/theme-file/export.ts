/** SOURCE OF TRUTH: "Download theme file" — WHAT: a theme and everything it needs to look the same elsewhere, as one zip (`format.ts`): saved and draft templates, settings, its own files, and which pages used its templates / WHY: a theme built in one shop (or on a computer) moves to another without touching either database. Reads only; holds no shop, customer or app data */
import {
  article,
  blog,
  collection,
  page,
  product,
  type StoreTx,
  themeFile,
  themeTemplate,
} from '@commerce/db'
import { eq, isNotNull } from 'drizzle-orm'
import { strToU8, type Zippable, zipSync } from 'fflate'
import { getTheme, ThemeLibraryError, themePacksOf } from '../theme/library'
import { type TemplateKey, templateName } from '../theme/templates-data'
import { withOwnThemePacks } from '../theme/theme-packs'
import { themeImportFor } from '../theme-import/bundle-store'
import {
  THEME_FILE_FORMAT,
  THEME_FILE_MANIFEST,
  THEME_FILE_VERSION,
  THIS_THEME_ASSETS,
  type ThemeFileAssignment,
  type ThemeFileManifest,
} from './format'

/** Handles listed per alternate template in the manifest. */
const HANDLES_LISTED = 200

/** A link to a theme's own file: `/theme-assets/<theme id>/<file>`. */
const ASSET_LINK = /\/theme-assets\/([0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12})\/([^"\\?#\s)]+)/gi

const TABLES = { product, collection, page, blog, article } as const

/** Which products, pages and so on use each of the theme's alternates. */
async function assignmentsOf(
  tx: StoreTx,
  templates: readonly { template: string; suffix: string }[],
): Promise<ThemeFileAssignment[]> {
  const out: ThemeFileAssignment[] = []
  for (const kind of Object.keys(TABLES) as (keyof typeof TABLES)[]) {
    const wanted = templates.filter((t) => t.template === kind && t.suffix)
    if (wanted.length === 0) continue
    const table = TABLES[kind]
    const rows = await tx
      .select({ handle: table.handle, suffix: table.templateSuffix })
      .from(table)
      .where(isNotNull(table.templateSuffix))
      .orderBy(table.handle)
    for (const { suffix } of wanted) {
      const handles = rows.filter((r) => r.suffix === suffix).map((r) => r.handle)
      if (handles.length) out.push({ kind, suffix, handles: handles.slice(0, HANDLES_LISTED) })
    }
  }
  return out
}

/** The theme as a zip, and the name to save it under. */
export async function exportThemeFile(
  tx: StoreTx,
  storeId: string,
  themeId: string,
): Promise<{ name: string; bytes: Uint8Array }> {
  const found = await getTheme(tx, themeId)
  if (!found) throw new ThemeLibraryError('THEME_NOT_FOUND', 'Theme not found')
  const templates = await tx
    .select({
      template: themeTemplate.template,
      suffix: themeTemplate.suffix,
      sections: themeTemplate.sections,
      draft: themeTemplate.draft,
    })
    .from(themeTemplate)
    .where(eq(themeTemplate.themeId, themeId))
    .orderBy(themeTemplate.template, themeTemplate.suffix)
  const files = await tx
    .select({
      path: themeFile.path,
      body: themeFile.body,
      draftBody: themeFile.draftBody,
      encoding: themeFile.encoding,
    })
    .from(themeFile)
    .where(eq(themeFile.themeId, themeId))
    .orderBy(themeFile.path)
  const record = await themeImportFor(tx, themeId)

  // A copied theme can still point at a file of the theme it was copied from; it has that file too.
  const own = new Set(files.map((f) => f.path))
  const json = (value: unknown) =>
    strToU8(
      JSON.stringify(value, null, 2).replace(ASSET_LINK, (link, id: string, file: string) =>
        id.toLowerCase() === themeId.toLowerCase() || own.has(`assets/${file}`)
          ? `${THIS_THEME_ASSETS}${file}`
          : link,
      ),
    )

  const drafts = files.filter((f) => f.draftBody !== null)
  const manifest: ThemeFileManifest = {
    format: THEME_FILE_FORMAT,
    version: THEME_FILE_VERSION,
    name: found.name,
    exportedAt: new Date().toISOString(),
    counts: { templates: templates.length, files: files.length, drafts: drafts.length },
    assignments: await assignmentsOf(tx, templates),
  }
  // The packs its editor offers now, as its own list (as Duplicate does).
  const settings = withOwnThemePacks(found.settings, await themePacksOf(tx, storeId, found))

  const entries: Zippable = {
    [THEME_FILE_MANIFEST]: json(manifest),
    'settings.json': json(settings),
  }
  for (const t of templates) {
    entries[`templates/${templateName(t.template as TemplateKey, t.suffix)}.json`] = json({
      sections: t.sections,
      ...(t.draft === null ? {} : { draft: t.draft }),
    })
  }
  for (const f of files) {
    entries[`files/${f.path}`] =
      f.encoding === 'base64' ? new Uint8Array(Buffer.from(f.body, 'base64')) : strToU8(f.body)
  }
  for (const f of drafts) entries[`drafts/${f.path}`] = strToU8(f.draftBody ?? '')
  if (record) {
    const { fileName, themeInfo, settings: values, report } = record
    entries['import.json'] = json({ fileName, themeInfo, settings: values, report })
  }
  const slug = found.name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '')
  return { name: `${slug || 'theme'}-theme.zip`, bytes: zipSync(entries, { level: 6 }) }
}
