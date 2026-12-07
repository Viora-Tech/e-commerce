/** SOURCE OF TRUTH: theme version history — WHAT snapshots of a theme's saved templates each time it is saved or published, the newest 20 per template, listing them, previewing one, and restoring one into the drafts / WHY a merchant can see and undo what went live without anything ever being republished behind their back. */
import { newId, type StoreTx, theme, themeTemplate, themeVersion } from '@commerce/db'
import { and, desc, eq, inArray, sql } from 'drizzle-orm'
import { ThemeLibraryError } from './library'
import {
  defaultTemplate,
  parseTemplateData,
  type TemplateData,
  type TemplateKey,
} from './templates-data'
import { mergeChanges, type VersionChanges, versionChanges } from './version-changes'

/** Versions kept per template of a theme; older ones are removed when a new one is taken. */
export const VERSIONS_KEPT = 20

export type VersionReason = 'publish' | 'save'

/** One publish or save: when, by whom, why, and which templates it holds. */
export type ThemeVersionBatch = {
  batchId: string
  reason: VersionReason
  createdAt: Date
  createdBy: string | null
  templates: { template: TemplateKey; suffix: string }[]
  /** What it changed against each template's version before it (the short summary line). */
  changes: VersionChanges
}

/** A template's draft before a restore put a version there, for Undo (`putBackDrafts`). */
export type ReplacedDraft = {
  template: string
  suffix: string
  /** The draft it had (null: none), unless the restore created the template (`created`). */
  draft: unknown
  created: boolean
}

/**
 * Copies every saved template of a theme into its history as one batch, then keeps only the
 * newest `VERSIONS_KEPT` per template. Returns the batch id, or null when the theme has no
 * saved templates yet (it still renders its code defaults; nothing to remember).
 */
export async function snapshotTheme(
  tx: StoreTx,
  storeId: string,
  input: { themeId: string; reason: VersionReason; by?: string | undefined },
): Promise<string | null> {
  const rows = await tx
    .select({
      template: themeTemplate.template,
      suffix: themeTemplate.suffix,
      sections: themeTemplate.sections,
    })
    .from(themeTemplate)
    .where(eq(themeTemplate.themeId, input.themeId))
  if (!rows.length) return null
  const batchId = newId()
  await tx.insert(themeVersion).values(
    rows.map((r) => ({
      id: newId(),
      storeId,
      themeId: input.themeId,
      batchId,
      reason: input.reason,
      template: r.template,
      suffix: r.suffix,
      sections: r.sections,
      createdBy: input.by ?? null,
    })),
  )
  // Keep the newest VERSIONS_KEPT per template: number them newest first, drop the rest.
  await tx.execute(sql`
    delete from ${themeVersion} where ${themeVersion.id} in (
      select id from (
        select id, row_number() over (
          partition by template, suffix order by created_at desc, id desc
        ) as n
        from ${themeVersion} where ${themeVersion.themeId} = ${input.themeId}
      ) ranked where n > ${VERSIONS_KEPT}
    )`)
  return batchId
}

/** A theme's history, newest first, one entry per publish or save, with what each changed. */
export async function listThemeVersions(
  tx: StoreTx,
  themeId: string,
): Promise<ThemeVersionBatch[]> {
  const rows = await tx
    .select({
      batchId: themeVersion.batchId,
      reason: themeVersion.reason,
      createdAt: themeVersion.createdAt,
      createdBy: themeVersion.createdBy,
      template: themeVersion.template,
      suffix: themeVersion.suffix,
      sections: themeVersion.sections,
    })
    .from(themeVersion)
    .where(eq(themeVersion.themeId, themeId))
    .orderBy(desc(themeVersion.createdAt), themeVersion.template, themeVersion.suffix)
  // Each template's versions newest first: a row's "before" is the next one of its template.
  const older = new Map<(typeof rows)[number], TemplateData | null>()
  const lastSeen = new Map<string, (typeof rows)[number]>()
  for (const r of rows) {
    const key = `${r.template}.${r.suffix}`
    const newer = lastSeen.get(key)
    if (newer) older.set(newer, parseTemplateData(r.sections))
    lastSeen.set(key, r)
  }
  const batches = new Map<string, ThemeVersionBatch & { parts: VersionChanges[] }>()
  for (const r of rows) {
    let batch = batches.get(r.batchId)
    if (!batch) {
      batch = {
        batchId: r.batchId,
        reason: r.reason === 'publish' ? 'publish' : 'save',
        createdAt: r.createdAt,
        createdBy: r.createdBy,
        templates: [],
        changes: { added: [], removed: [], edited: [] },
        parts: [],
      }
      batches.set(r.batchId, batch)
    }
    batch.templates.push({ template: r.template as TemplateKey, suffix: r.suffix })
    const data = parseTemplateData(r.sections)
    // The oldest version kept of a template has nothing before it: no line for it.
    if (data && older.has(r)) batch.parts.push(versionChanges(older.get(r) ?? null, data))
  }
  return [...batches.values()].map(({ parts, ...batch }) => ({
    ...batch,
    changes: mergeChanges(parts),
  }))
}

/** A template as one version saved it (the storefront's version preview); null when not in it. */
export async function versionTemplate(
  tx: StoreTx,
  input: { themeId: string; batchId: string; template: TemplateKey; suffix: string },
): Promise<TemplateData | null> {
  const [row] = await tx
    .select({ sections: themeVersion.sections })
    .from(themeVersion)
    .where(
      and(
        eq(themeVersion.themeId, input.themeId),
        eq(themeVersion.batchId, input.batchId),
        eq(themeVersion.template, input.template),
        eq(themeVersion.suffix, input.suffix),
      ),
    )
  return row ? parseTemplateData(row.sections) : null
}

/**
 * Puts a version back as the theme's drafts, template by template: Customize and previews show
 * it, shoppers see nothing until the merchant saves (and, for an unpublished theme, publishes).
 * A template the theme no longer has is created from the version. Returns how many templates.
 */
export async function restoreThemeVersion(
  tx: StoreTx,
  storeId: string,
  input: { themeId: string; batchId: string },
): Promise<{ restored: number; replaced: ReplacedDraft[] }> {
  const [found] = await tx.select({ id: theme.id }).from(theme).where(eq(theme.id, input.themeId))
  if (!found) throw new ThemeLibraryError('THEME_NOT_FOUND', `No theme ${input.themeId}`)
  const rows = await tx
    .select({
      template: themeVersion.template,
      suffix: themeVersion.suffix,
      sections: themeVersion.sections,
    })
    .from(themeVersion)
    .where(and(eq(themeVersion.themeId, input.themeId), eq(themeVersion.batchId, input.batchId)))
  if (!rows.length) throw new ThemeLibraryError('THEME_NOT_FOUND', 'That version no longer exists')
  const existing = await tx
    .select({
      id: themeTemplate.id,
      template: themeTemplate.template,
      suffix: themeTemplate.suffix,
      draft: themeTemplate.draft,
    })
    .from(themeTemplate)
    .where(
      and(
        eq(themeTemplate.themeId, input.themeId),
        inArray(
          themeTemplate.template,
          rows.map((r) => r.template),
        ),
      ),
    )
  const replaced: ReplacedDraft[] = []
  for (const r of rows) {
    const row = existing.find((e) => e.template === r.template && e.suffix === r.suffix)
    replaced.push({
      template: r.template,
      suffix: r.suffix,
      draft: row?.draft ?? null,
      created: !row,
    })
    if (row) {
      await tx
        .update(themeTemplate)
        .set({ draft: r.sections, updatedAt: new Date() })
        .where(eq(themeTemplate.id, row.id))
    } else {
      await tx.insert(themeTemplate).values({
        id: newId(),
        storeId,
        themeId: input.themeId,
        template: r.template,
        suffix: r.suffix,
        // Saved stays the code default: only the draft holds the version until Save.
        sections: defaultTemplate(r.template as TemplateKey),
        draft: r.sections,
      })
    }
  }
  return { restored: rows.length, replaced }
}

/**
 * Undo of a restore: each template's draft back as it was before (`restoreThemeVersion`'s
 * `replaced`), and a template the restore created removed again. Only drafts change.
 */
export async function putBackDrafts(
  tx: StoreTx,
  themeId: string,
  replaced: readonly ReplacedDraft[],
): Promise<void> {
  for (const r of replaced) {
    const where = and(
      eq(themeTemplate.themeId, themeId),
      eq(themeTemplate.template, r.template),
      eq(themeTemplate.suffix, r.suffix),
    )
    if (r.created) {
      await tx.delete(themeTemplate).where(where)
    } else {
      const draft = r.draft === null ? null : parseTemplateData(r.draft)
      await tx.update(themeTemplate).set({ draft, updatedAt: new Date() }).where(where)
    }
  }
}
