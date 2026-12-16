import { newId, type StoreTx, theme, themeTemplate } from '@commerce/db'
import { and, eq, isNotNull, sql } from 'drizzle-orm'
import { bindingProblems } from '../dynamic-sources/format'
import { assertTemplateBindings, InvalidBindings } from '../dynamic-sources/service'
import { blocksPageTemplate } from './blocks-theme-pages'
import { sanitizeTemplateEmbeds } from './embeds'
import { ThemeLibraryError } from './library-error'
import { reassignTemplate } from './template-assignments'
import { templateCovers } from './template-cover'
import {
  type AlternateKind,
  comparableTemplate,
  defaultTemplate,
  isTemplateKey,
  parseTemplateData,
  stableTemplateJson,
  TEMPLATE_SUFFIX,
  type TemplateData,
  type TemplateKey,
  withoutLiquidSections,
} from './templates-data'
import { parseOwnThemePacks } from './theme-packs'

/**
 * Theme templates on the server. Rows are created lazily: a template with no row
 * renders its code default, so only what a merchant touched is stored. Edits
 * land in `draft` (the preview shows them) until Save copies them to `sections`,
 * which is all the live storefront ever reads.
 */

export type TemplateSummary = {
  template: TemplateKey
  suffix: string
  hasDraft: boolean
  updatedAt: Date
}

export type LoadedTemplate = {
  template: TemplateKey
  suffix: string
  data: TemplateData
  /** True when `data` is an unsaved draft. */
  draft: boolean
  /**
   * With a draft: the saved template it would replace, so the editor can tell a draft that
   * changes nothing (an add then undo) from a real edit after its own normalising.
   */
  saved?: TemplateData
  /** False when nothing is stored and `data` is the code default. */
  stored: boolean
}

function assertSuffix(suffix: string): void {
  if (!TEMPLATE_SUFFIX.test(suffix)) {
    throw new ThemeLibraryError(
      'THEME_NAME_INVALID',
      'Template names use lowercase letters, numbers and hyphens',
    )
  }
}

async function assertTheme(tx: StoreTx, themeId: string): Promise<void> {
  const [row] = await tx.select({ id: theme.id }).from(theme).where(eq(theme.id, themeId))
  if (!row) throw new ThemeLibraryError('THEME_NOT_FOUND', `No theme ${themeId}`)
}

async function findRow(tx: StoreTx, themeId: string, key: TemplateKey, suffix: string) {
  const [row] = await tx
    .select()
    .from(themeTemplate)
    .where(
      and(
        eq(themeTemplate.themeId, themeId),
        eq(themeTemplate.template, key),
        eq(themeTemplate.suffix, suffix),
      ),
    )
  return row ?? null
}

/** Every stored template of a theme, for the editor's template picker. */
export async function listTemplates(tx: StoreTx, themeId: string): Promise<TemplateSummary[]> {
  const rows = await tx
    .select({
      template: themeTemplate.template,
      suffix: themeTemplate.suffix,
      hasDraft: sql<boolean>`${themeTemplate.draft} is not null`,
      updatedAt: themeTemplate.updatedAt,
    })
    .from(themeTemplate)
    .where(eq(themeTemplate.themeId, themeId))
    .orderBy(themeTemplate.template, themeTemplate.suffix)
  return rows.map((r) => ({ ...r, template: r.template as TemplateKey }))
}

/**
 * The template to render. An alternate that no longer exists falls back to the
 * default template, and a default with no row to the code default. `withDraft`
 * is for the editor and the preview only.
 */
export async function loadTemplate(
  tx: StoreTx,
  themeId: string,
  key: TemplateKey,
  suffix = '',
  options: { withDraft?: boolean } = {},
): Promise<LoadedTemplate> {
  const row =
    (suffix ? await findRow(tx, themeId, key, suffix) : null) ??
    (await findRow(tx, themeId, key, ''))
  if (!row) {
    const data = await codeDefault(tx, themeId, key)
    return { template: key, suffix: '', data, draft: false, stored: false }
  }
  // A row made by the editor's first draft holds the plain code default; a Blocks theme's own
  // default replaces it (and a draft that is that plain default is no edit).
  const parsed = parseTemplateData(row.sections)
  const plain = (d: TemplateData | null) => d !== null && sameTemplate(d, defaultTemplate(key))
  const saved = parsed === null || plain(parsed) ? await codeDefault(tx, themeId, key) : parsed
  const raw = options.withDraft ? parseTemplateData(row.draft) : null
  // The editor fills a section's defaults into its first draft: one lone main section is still
  // the plain default, so it hides no Blocks section from the editor. Only for pages that have
  // one: a home page of just a Hero is a real edit (a restored version, say).
  const onlyMain = (d: TemplateData) =>
    blocksPageTemplate(key) !== null &&
    d.content.length === 1 &&
    d.content[0]?.type === defaultTemplate(key).content[0]?.type
  const stored = raw && onlyMain(raw) && !plain(saved) && !onlyMain(saved) ? null : raw
  // A draft equal to the saved template is no edit (Save would change nothing).
  const draft =
    stored &&
    stableTemplateJson(comparableTemplate(stored)) !== stableTemplateJson(comparableTemplate(saved))
      ? stored
      : null
  return {
    template: key,
    suffix: row.suffix,
    data: draft ?? saved,
    draft: draft !== null,
    ...(draft ? { saved } : {}),
    stored: true,
  }
}

const sameTemplate = (a: TemplateData, b: TemplateData) =>
  stableTemplateJson(comparableTemplate(a)) === stableTemplateJson(comparableTemplate(b))

/** What a template with no stored row draws: a Blocks theme's own section, else the code default. */
async function codeDefault(tx: StoreTx, themeId: string, key: TemplateKey): Promise<TemplateData> {
  // Only templates with a Blocks version look the theme up.
  const blocks = blocksPageTemplate(key)
  return blocks && (await isBlocksTheme(tx, themeId)) ? blocks : defaultTemplate(key)
}

/**
 * A theme made from "Blocks" (its own packs hold `blocks`): its product page and the other
 * resource templates it has a Blocks section for open as those, not the older fixed sections.
 */
async function isBlocksTheme(tx: StoreTx, themeId: string): Promise<boolean> {
  const [row] = await tx
    .select({ settings: theme.settings })
    .from(theme)
    .where(eq(theme.id, themeId))
  return parseOwnThemePacks(row?.settings)?.includes('blocks') === true
}

/** The live theme's id, or null for a store that has none yet. */
export async function mainThemeId(tx: StoreTx): Promise<string | null> {
  const [row] = await tx.select({ id: theme.id }).from(theme).where(eq(theme.role, 'main'))
  return row?.id ?? null
}

/** Stores an unsaved edit. A template with no row gets one, its saved state the default. */
export async function saveTemplateDraft(
  tx: StoreTx,
  storeId: string,
  input: { themeId: string; template: TemplateKey; suffix: string; data: TemplateData },
): Promise<void> {
  assertSuffix(input.suffix)
  await assertTheme(tx, input.themeId)
  // Custom HTML is stored only after the embed allow-list, wherever it is nested.
  const data = sanitizeTemplateEmbeds(input.data)
  // Drafts get the cheap checks (shape, scope, fixed-field types); Save checks the store's sources.
  const problems = bindingProblems(data, input.template)
  if (problems.length) throw new ThemeLibraryError('THEME_SOURCE_INVALID', problems.join('. '))
  const existing = await findRow(tx, input.themeId, input.template, input.suffix)
  if (existing) {
    // A draft that matches the saved template is no edit: store none, so Save has nothing to do.
    const saved = parseTemplateData(existing.sections)
    const same =
      saved !== null &&
      stableTemplateJson(comparableTemplate(saved)) === stableTemplateJson(comparableTemplate(data))
    await tx
      .update(themeTemplate)
      .set({ draft: same ? null : data, updatedAt: new Date() })
      .where(eq(themeTemplate.id, existing.id))
    return
  }
  if (input.suffix) {
    throw new ThemeLibraryError('THEME_NOT_FOUND', 'Create the template before editing it')
  }
  await tx.insert(themeTemplate).values({
    id: newId(),
    storeId,
    themeId: input.themeId,
    template: input.template,
    suffix: '',
    sections: await codeDefault(tx, input.themeId, input.template),
    draft: data,
  })
}

/**
 * Save: every draft of the theme becomes its saved sections. Returns how many
 * changed. Refused when a connected setting reads a source this store no longer
 * has (a deleted metafield, a hidden metaobject), so nothing half-saves.
 */
export async function commitTemplateDrafts(tx: StoreTx, themeId: string): Promise<number> {
  const drafts = await tx
    .select({ template: themeTemplate.template, draft: themeTemplate.draft })
    .from(themeTemplate)
    .where(and(eq(themeTemplate.themeId, themeId), isNotNull(themeTemplate.draft)))
  try {
    await assertTemplateBindings(
      tx,
      drafts.flatMap((d) => {
        const data = parseTemplateData(d.draft)
        return data ? [{ template: d.template, data }] : []
      }),
    )
  } catch (err) {
    if (err instanceof InvalidBindings) {
      throw new ThemeLibraryError('THEME_SOURCE_INVALID', err.problems.join('. '))
    }
    throw err
  }
  const rows = await tx
    .update(themeTemplate)
    .set({ sections: sql`${themeTemplate.draft}`, draft: null, updatedAt: new Date() })
    .where(and(eq(themeTemplate.themeId, themeId), isNotNull(themeTemplate.draft)))
    .returning({ id: themeTemplate.id })
  return rows.length
}

/**
 * Save for one template (Edit code): its draft becomes its saved sections; the theme's other
 * drafts stay drafts. Same source check as `commitTemplateDrafts`. Returns whether it changed.
 */
export async function commitTemplateDraft(
  tx: StoreTx,
  input: { themeId: string; template: TemplateKey; suffix: string },
): Promise<boolean> {
  const row = await findRow(tx, input.themeId, input.template, input.suffix)
  const data = row ? parseTemplateData(row.draft) : null
  if (!row || !data) return false
  try {
    await assertTemplateBindings(tx, [{ template: row.template, data }])
  } catch (err) {
    if (err instanceof InvalidBindings) {
      throw new ThemeLibraryError('THEME_SOURCE_INVALID', err.problems.join('. '))
    }
    throw err
  }
  await tx
    .update(themeTemplate)
    .set({ sections: sql`${themeTemplate.draft}`, draft: null, updatedAt: new Date() })
    .where(eq(themeTemplate.id, row.id))
  return true
}

/** Themes with Customize edits not saved yet (the library's "Unsaved changes" chip). */
export async function themesWithDrafts(tx: StoreTx): Promise<Set<string>> {
  const rows = await tx
    .selectDistinct({ themeId: themeTemplate.themeId })
    .from(themeTemplate)
    .where(isNotNull(themeTemplate.draft))
  return new Set(rows.map((r) => r.themeId))
}

/**
 * Each theme's cover candidates (`templateCovers`): the first picture of its SAVED home page, for the Themes
 * page when no screenshot exists. Reads only the first sections' JSON, never the drafts.
 */
export async function themeCovers(tx: StoreTx): Promise<Map<string, string[]>> {
  const rows = await tx
    .select({
      themeId: themeTemplate.themeId,
      top: sql<unknown>`jsonb_path_query_array(${themeTemplate.sections}, '$.content[0 to 2]')`,
    })
    .from(themeTemplate)
    .where(and(eq(themeTemplate.template, 'home'), eq(themeTemplate.suffix, '')))
  const covers = new Map<string, string[]>()
  for (const row of rows) {
    const found = templateCovers({ content: row.top })
    if (found.length > 0) covers.set(row.themeId, found)
  }
  return covers
}

/** Throws away every unsaved edit of the theme. */
export async function discardTemplateDrafts(tx: StoreTx, themeId: string): Promise<void> {
  await tx
    .update(themeTemplate)
    .set({ draft: null })
    .where(and(eq(themeTemplate.themeId, themeId), isNotNull(themeTemplate.draft)))
}

/**
 * Shopify's "Create template": a new alternate such as `product.preorder`,
 * starting as a copy of the template it is based on (the default when blank).
 */
export async function createTemplateAlternate(
  tx: StoreTx,
  storeId: string,
  input: { themeId: string; template: TemplateKey; suffix: string; basedOn?: string | undefined },
): Promise<LoadedTemplate> {
  if (!input.suffix) {
    throw new ThemeLibraryError('THEME_NAME_INVALID', 'Give the template a name')
  }
  assertSuffix(input.suffix)
  await assertTheme(tx, input.themeId)
  if (await findRow(tx, input.themeId, input.template, input.suffix)) {
    throw new ThemeLibraryError('THEME_NAME_INVALID', 'A template with that name already exists')
  }
  const source = await loadTemplate(tx, input.themeId, input.template, input.basedOn ?? '', {
    withDraft: true,
  })
  await tx.insert(themeTemplate).values({
    id: newId(),
    storeId,
    themeId: input.themeId,
    template: input.template,
    suffix: input.suffix,
    sections: source.data,
  })
  return { ...source, suffix: input.suffix, draft: false, stored: true }
}

/** Deletes an alternate. Resources assigned to it fall back to the default template. */
export async function deleteTemplateAlternate(
  tx: StoreTx,
  input: { themeId: string; template: TemplateKey; suffix: string },
): Promise<void> {
  if (!input.suffix) {
    throw new ThemeLibraryError('THEME_LIVE', 'The default template cannot be deleted')
  }
  await tx
    .delete(themeTemplate)
    .where(
      and(
        eq(themeTemplate.themeId, input.themeId),
        eq(themeTemplate.template, input.template),
        eq(themeTemplate.suffix, input.suffix),
      ),
    )
}

/**
 * Renames an alternate (`product.preorder` to `product.pre-order`) in this theme. The default
 * cannot be renamed. Resources assigned to the old name follow it: assignments are store-wide,
 * so other themes that still have the old name keep it, unused, until renamed there too.
 * Returns how many resources moved.
 */
export async function renameTemplateAlternate(
  tx: StoreTx,
  input: { themeId: string; template: AlternateKind; from: string; to: string },
): Promise<number> {
  if (!input.from) {
    throw new ThemeLibraryError('THEME_LIVE', 'The default template cannot be renamed')
  }
  if (!input.to) throw new ThemeLibraryError('THEME_NAME_INVALID', 'Give the template a name')
  assertSuffix(input.to)
  if (input.to === input.from) return 0
  if (!(await findRow(tx, input.themeId, input.template, input.from))) {
    throw new ThemeLibraryError('THEME_NOT_FOUND', 'That template no longer exists')
  }
  if (await findRow(tx, input.themeId, input.template, input.to)) {
    throw new ThemeLibraryError('THEME_NAME_INVALID', 'A template with that name already exists')
  }
  await tx
    .update(themeTemplate)
    .set({ suffix: input.to, updatedAt: new Date() })
    .where(
      and(
        eq(themeTemplate.themeId, input.themeId),
        eq(themeTemplate.template, input.template),
        eq(themeTemplate.suffix, input.from),
      ),
    )
  return reassignTemplate(tx, input.template, input.from, input.to)
}

/**
 * Copies a theme's saved templates onto another (duplicate, new theme from a preset).
 * `withoutLiquid` drops the source's imported Shopify sections (see `withoutLiquidSections`):
 * a theme that does not get the source's files cannot render them.
 */
export async function copyTemplates(
  tx: StoreTx,
  storeId: string,
  fromThemeId: string,
  toThemeId: string,
  opts: { withoutLiquid?: boolean } = {},
): Promise<void> {
  const rows = await tx
    .select({
      template: themeTemplate.template,
      suffix: themeTemplate.suffix,
      sections: themeTemplate.sections,
    })
    .from(themeTemplate)
    .where(eq(themeTemplate.themeId, fromThemeId))
  if (rows.length === 0) return
  await tx
    .insert(themeTemplate)
    .values(
      rows.map((r) => ({
        ...r,
        sections:
          opts.withoutLiquid && isTemplateKey(r.template)
            ? withoutLiquidSections(r.template, r.sections)
            : r.sections,
        id: newId(),
        storeId,
        themeId: toThemeId,
      })),
    )
    .onConflictDoNothing()
}
