import { settingsSecret } from '@commerce/config'
import {
  createBlankTheme,
  createBlocksTheme,
  createThemeFromPreset,
  deleteTheme,
  duplicateTheme,
  ensureMainTheme,
  exportThemeFile,
  getTheme,
  importedSectionCounts,
  importedThemeIds,
  listThemes,
  listThemeVersions,
  liveThemeLogoUrl,
  permissions,
  publishTheme,
  putBackDrafts,
  queueThemeConvert,
  queueThemeScreenshot,
  renameTheme,
  restoreThemeVersion,
  saveImportedThemeSettings,
  saveThemePacks,
  setThemeThumbnail,
  signThemePreviewToken,
  signThemeShareToken,
  snapshotTheme,
  storeThemePacks,
  THEME_PACK_IDS,
  THEME_PRESET_IDS,
  type ThemePackId,
  type ThemeRecord,
  ThemeSchema,
  themeCovers,
  themeNeeds,
  themePacksOf,
  themesWithDrafts,
  updateThemeSettings,
  webPerformance,
} from '@commerce/core'
import { LiquidSectionPlacementSchema } from '@commerce/core/theme-import'
import { ORPCError } from '@orpc/server'
import { z } from 'zod'
import { can, canDetached, heavy } from '../procedures'
import { proposeSection } from '../services/ai/section-writer'
import { storeRegistries } from '../services/apps.service'
import { storageProviderFor } from '../services/media.service'
import {
  importThemeZip,
  liquidEditorHead,
  liquidEditorInfo,
  renderLiquidForEditor,
  themeImportReport,
} from '../services/theme-import.service'
import {
  decodeThumbnail,
  InvalidThumbnail,
  THUMBNAIL_DATA_URL_MAX,
  uploadThumbnail,
} from '../services/theme-thumbnail.service'
import { themeCodeRouter } from './theme-code'
import { IdInput, libraryErrors, savedBy } from './theme-helpers'
import { customSectionsRouter, templatesRouter } from './theme-templates'

/** The largest theme zip the import accepts (Shopify's own themes are a few MB). */
const THEME_ZIP_MAX_BYTES = 50 * 1024 * 1024

/** Theme settings values by setting id (`settings_schema.json`); each is cleaned by its type. */
const ThemeSettingValues = z
  .record(z.string().min(1).max(100), z.unknown())
  .refine((v) => Object.keys(v).length <= 500, 'Too many settings')

/**
 * Uploaded themes: add a zip (always a NEW unpublished theme), read a Shopify theme's
 * import report, and the Customize canvas's renders of its Liquid sections.
 */
const importRouter = {
  /**
   * Adds a theme zip: Shopify's, or one from "Download theme file" (`report` is null for that one).
   * The store's import budget (`heavy`): an import unpacks a zip and downloads its files.
   */
  shopify: can(permissions.ONLINE_STORE_WRITE)
    .use(heavy('import'))
    .input(
      z.object({
        file: z
          .instanceof(File)
          .refine(
            (f) => f.size > 0 && f.size <= THEME_ZIP_MAX_BYTES,
            'Upload a theme zip under 50 MB',
          ),
        shopifyHost: z.string().trim().max(200).optional(),
      }),
    )
    .handler(({ context, input }) =>
      libraryErrors(async () => {
        const { storeId } = context.scope
        const result = await importThemeZip(
          context.tx,
          storeId,
          { ...input, by: savedBy(context) },
          context.mediaProcess,
        )
        const created = await getTheme(context.tx, result.themeId)
        if (!created) throw new ORPCError('NOT_FOUND', { message: 'Theme not found' })
        // A theme file carries no picture of the home page, so the worker takes one.
        if (!result.report) {
          await queueThemeScreenshot(context.themeScreenshots, { storeId, themeId: created.id })
        }
        // A Shopify theme: convert its sections to the readable format in the background.
        await queueThemeConvert(context.tx, context.themeConvert, { storeId, themeId: created.id })
        return {
          theme: await presentOne(context.tx, storeId, created),
          report: result.report,
        }
      }),
    ),

  report: can(permissions.ONLINE_STORE_READ)
    .input(IdInput)
    .handler(async ({ context, input }) => {
      const found = await themeImportReport(context.tx, input.id)
      if (!found) throw new ORPCError('NOT_FOUND', { message: 'This theme was not imported' })
      return found
    }),

  /** Schemas, labels and the theme's head for Customize; null for our own themes. */
  editor: can(permissions.ONLINE_STORE_READ)
    .input(z.object({ themeId: z.string().uuid() }))
    .handler(({ context, input }) =>
      liquidEditorInfo(context.tx, context.scope.storeId, input.themeId),
    ),

  /** The canvas's HTML for imported sections, keyed by section id (scripts removed). */
  render: can(permissions.ONLINE_STORE_READ)
    .input(
      z.object({
        themeId: z.string().uuid(),
        sections: z.array(LiquidSectionPlacementSchema).max(60),
        /** Unsaved Theme settings to preview in place of the saved ones. */
        themeSettings: ThemeSettingValues.optional(),
      }),
    )
    .handler(({ context, input }) =>
      renderLiquidForEditor(
        context.tx,
        context.scope.storeId,
        input.themeId,
        input.sections,
        input.themeSettings,
      ),
    ),

  /** The theme's head for the canvas with unsaved Theme settings previewed (colours, fonts). */
  head: can(permissions.ONLINE_STORE_READ)
    .input(z.object({ themeId: z.string().uuid(), themeSettings: ThemeSettingValues }))
    .handler(({ context, input }) =>
      liquidEditorHead(context.tx, context.scope.storeId, input.themeId, input.themeSettings),
    ),

  /** Saves an imported theme's own Theme settings (favicon, colours, fonts…); returns the saved values. */
  saveSettings: can(permissions.ONLINE_STORE_WRITE)
    .input(z.object({ themeId: z.string().uuid(), values: ThemeSettingValues }))
    .handler(({ context, input }) =>
      libraryErrors(async () => ({
        settings: await saveImportedThemeSettings(context.tx, {
          themeId: input.themeId,
          values: input.values,
          by: savedBy(context),
        }),
      })),
    ),
}

/**
 * What the library shows beside a theme beyond its row: unsaved edits, imported sections, and the
 * store-level section packs a theme without its own list follows.
 */
type ThemeFacts = {
  imported: boolean
  hasDraft: boolean
  sectionCount: number | null
  storePacks: ThemePackId[]
  cover: string | null
  /** Every cover candidate, best first; the card tries the next when one fails to load. */
  covers: string[]
}

const NO_FACTS: ThemeFacts = {
  imported: false,
  hasDraft: false,
  sectionCount: null,
  storePacks: [],
  cover: null,
  covers: [],
}

/**
 * A theme as the admin sees it, with a signed token that lets the storefront render
 * exactly this theme (for the library thumbnail, the Preview button and the editor).
 */
function present(storeId: string, t: ThemeRecord, facts: ThemeFacts = NO_FACTS) {
  return {
    ...t,
    /** Imported from a Shopify theme zip: renders through the Liquid engine, has a report. */
    imported: facts.imported,
    /** Customize holds edits that are not saved yet. */
    hasDraft: facts.hasDraft,
    /** Liquid sections an imported theme brought; null for our own (they share one library). */
    sectionCount: facts.sectionCount,
    /** Section packs (Zero Drift…) its Customize Add menu offers: its own, else the store's. */
    packs: t.ownPacks ?? facts.storePacks,
    /** The saved home page's first picture (hero poster), shown until a screenshot exists. */
    cover: facts.cover,
    covers: facts.covers,
    previewToken: signThemePreviewToken({ secret: settingsSecret(), storeId, themeId: t.id }),
  }
}

type LibraryTx = Parameters<typeof importedThemeIds>[0]

/** The facts for every theme of the store, read once for a whole list. */
async function libraryFacts(tx: LibraryTx, storeId: string): Promise<(id: string) => ThemeFacts> {
  const [imported, drafts, counts, storePacks, covers] = await Promise.all([
    importedThemeIds(tx),
    themesWithDrafts(tx),
    importedSectionCounts(tx),
    storeThemePacks(tx, storeId),
    themeCovers(tx),
  ])
  return (id) => ({
    imported: imported.has(id),
    hasDraft: drafts.has(id),
    sectionCount: counts.get(id) ?? null,
    storePacks,
    cover: covers.get(id)?.[0] ?? null,
    covers: covers.get(id) ?? [],
  })
}

/** `present`, with the facts read for this one theme. */
async function presentOne(tx: LibraryTx, storeId: string, t: ThemeRecord) {
  return present(storeId, t, (await libraryFacts(tx, storeId))(t.id))
}

/**
 * Version history (`@commerce/core` theme/versions): what went live, newest first, and
 * restoring one into the drafts. Restore never publishes.
 */
const versionsRouter = {
  list: can(permissions.ONLINE_STORE_READ)
    .input(z.object({ themeId: z.string().uuid() }))
    .handler(({ context, input }) => listThemeVersions(context.tx, input.themeId)),

  /** Puts a version back as the drafts; `replaced` is what Undo hands to `putBack`. */
  restore: can(permissions.ONLINE_STORE_WRITE)
    .input(z.object({ themeId: z.string().uuid(), batchId: z.string().uuid() }))
    .handler(({ context, input }) =>
      libraryErrors(() => restoreThemeVersion(context.tx, context.scope.storeId, input)),
    ),

  /** Undo of a restore: the drafts as they were before it. */
  putBack: can(permissions.ONLINE_STORE_WRITE)
    .input(
      z.object({
        themeId: z.string().uuid(),
        replaced: z
          .array(
            z.object({
              template: z.string().max(40),
              suffix: z.string().max(40),
              draft: z.unknown(),
              created: z.boolean(),
            }),
          )
          .max(200),
      }),
    )
    .handler(async ({ context, input }) => {
      await putBackDrafts(context.tx, input.themeId, input.replaced)
      return { ok: true }
    }),
}

/** Online Store › Themes: the library, Shopify style. One theme is live (`main`). */
export const themesRouter = {
  templates: templatesRouter,
  versions: versionsRouter,
  customSections: customSectionsRouter,
  import: importRouter,
  code: themeCodeRouter,

  /** "Build with AI": one library section with its words filled in. A proposal only. */
  proposeSection: canDetached(permissions.ONLINE_STORE_WRITE)
    .input(
      z.object({
        request: z.string().trim().min(3).max(600),
        page: z.string().trim().min(1).max(60),
      }),
    )
    .handler(({ context, input, signal }) => proposeSection(context, input, signal)),

  /** The live theme's logo for the admin sidebar (every page load): one small read. */
  logo: can(permissions.ONLINE_STORE_READ).handler(({ context }) => liveThemeLogoUrl(context.tx)),

  /**
   * A theme's opt-in section packs (Zero Drift…): which pack sections its Customize Add menu
   * offers. Its own list, or for a theme from before packs were per theme, the store's.
   */
  packs: can(permissions.ONLINE_STORE_READ)
    .input(IdInput)
    .handler(({ context, input }) =>
      libraryErrors(async () => {
        const found = await getTheme(context.tx, input.id)
        if (!found) throw new ORPCError('NOT_FOUND', { message: 'Theme not found' })
        return themePacksOf(context.tx, context.scope.storeId, found)
      }),
    ),

  /** Turns section packs on or off for one theme: owners and administrators (settings manage). */
  setPacks: can(permissions.SETTINGS_MANAGE)
    .input(
      z.object({
        id: z.string().uuid(),
        packs: z.array(z.enum(THEME_PACK_IDS)).max(THEME_PACK_IDS.length),
      }),
    )
    .handler(({ context, input }) =>
      libraryErrors(() => saveThemePacks(context.tx, input.id, input.packs)),
    ),

  list: can(permissions.ONLINE_STORE_READ).handler(async ({ context }) => {
    const { storeId } = context.scope
    await ensureMainTheme(context.tx, storeId)
    const themes = await listThemes(context.tx)
    const facts = await libraryFacts(context.tx, storeId)
    // A live theme with no picture (an imported theme Customize cannot photograph) gets one
    // from the worker; repeat visits inside the delay share the same job.
    const live = themes.find((t) => t.role === 'main')
    if (live && !live.thumbnailUrl) {
      await queueThemeScreenshot(context.themeScreenshots, { storeId, themeId: live.id })
    }
    return themes.map((t) => present(storeId, t, facts(t.id)))
  }),

  /** Real shoppers' page speed for the Online store page: Core Web Vitals p75 and loads by device. */
  webPerformance: can(permissions.ONLINE_STORE_READ).handler(({ context }) =>
    webPerformance(context.tx),
  ),

  get: can(permissions.ONLINE_STORE_READ)
    .input(IdInput)
    .handler(async ({ context, input }) => {
      const found = await getTheme(context.tx, input.id)
      if (!found) throw new ORPCError('NOT_FOUND', { message: 'Theme not found' })
      return presentOne(context.tx, context.scope.storeId, found)
    }),

  /** Download theme file: the theme, its settings and its own files as one zip. */
  download: can(permissions.ONLINE_STORE_READ)
    .use(heavy('export'))
    .input(IdInput)
    .handler(({ context, input }) =>
      libraryErrors(async () => {
        const { name, bytes } = await exportThemeFile(context.tx, context.scope.storeId, input.id)
        return new File([bytes as Uint8Array<ArrayBuffer>], name, { type: 'application/zip' })
      }),
    ),

  /** What a theme points at that this store does not have yet: menus, products, pages, apps… */
  checkNeeds: can(permissions.ONLINE_STORE_READ)
    .input(IdInput)
    .handler(({ context, input }) =>
      libraryErrors(() => themeNeeds(context.tx, context.scope.storeId, input.id)),
    ),

  /** Share preview: a fresh token for a link to this theme that works for 14 days. */
  shareToken: can(permissions.ONLINE_STORE_READ)
    .input(IdInput)
    .handler(async ({ context, input }) => {
      const found = await getTheme(context.tx, input.id)
      if (!found) throw new ORPCError('NOT_FOUND', { message: 'Theme not found' })
      const { storeId } = context.scope
      return {
        token: signThemeShareToken({ secret: settingsSecret(), storeId, themeId: found.id }),
      }
    }),

  /** When a theme was last saved and by whom, so an open editor notices another save. */
  lastSaved: can(permissions.ONLINE_STORE_READ)
    .input(IdInput)
    .handler(async ({ context, input }) => {
      const found = await getTheme(context.tx, input.id)
      return found ? { at: found.updatedAt, by: found.updatedBy } : null
    }),

  create: can(permissions.ONLINE_STORE_WRITE)
    .input(z.object({ preset: z.enum(THEME_PRESET_IDS), name: z.string().max(50).optional() }))
    .handler(({ context, input }) =>
      libraryErrors(async () =>
        present(
          context.scope.storeId,
          await createThemeFromPreset(context.tx, context.scope.storeId, input, savedBy(context)),
        ),
      ),
    ),

  /** "Start from scratch": base settings and empty templates, nothing from the live theme. */
  createBlank: can(permissions.ONLINE_STORE_WRITE)
    .input(z.object({ name: z.string().max(50).optional() }))
    .handler(({ context, input }) =>
      libraryErrors(async () =>
        present(
          context.scope.storeId,
          await createBlankTheme(context.tx, context.scope.storeId, input, savedBy(context)),
        ),
      ),
    ),

  /** "Blocks": the theme built from groups and blocks; only its footer for now. */
  createBlocks: can(permissions.ONLINE_STORE_WRITE)
    .input(z.object({ name: z.string().max(50).optional() }))
    .handler(({ context, input }) =>
      libraryErrors(async () =>
        present(
          context.scope.storeId,
          await createBlocksTheme(context.tx, context.scope.storeId, input, savedBy(context)),
        ),
      ),
    ),

  update: can(permissions.ONLINE_STORE_WRITE)
    .input(z.object({ id: z.string().uuid(), settings: ThemeSchema }))
    .handler(({ context, input }) =>
      libraryErrors(async () =>
        presentOne(
          context.tx,
          context.scope.storeId,
          await updateThemeSettings(context.tx, input.id, input.settings, savedBy(context)),
        ),
      ),
    ),

  rename: can(permissions.ONLINE_STORE_WRITE)
    .input(z.object({ id: z.string().uuid(), name: z.string().max(80) }))
    .handler(({ context, input }) =>
      libraryErrors(async () =>
        presentOne(
          context.tx,
          context.scope.storeId,
          await renameTheme(context.tx, input.id, input.name, savedBy(context)),
        ),
      ),
    ),

  duplicate: can(permissions.ONLINE_STORE_WRITE)
    .input(IdInput)
    .handler(({ context, input }) =>
      libraryErrors(async () =>
        presentOne(
          context.tx,
          context.scope.storeId,
          await duplicateTheme(context.tx, context.scope.storeId, input.id, savedBy(context)),
        ),
      ),
    ),

  /**
   * The home page picture Customize takes on Save (a webp data URL, see
   * theme-thumbnail.service). Not a save itself: the theme's "Last saved" stays put.
   * `image: null` forgets a stored picture Customize found blank and could not retake, so the
   * Themes page shows its placeholder and the worker (where it has a browser) tries instead.
   */
  thumbnail: can(permissions.ONLINE_STORE_WRITE)
    .input(
      z.object({ id: z.string().uuid(), image: z.string().max(THUMBNAIL_DATA_URL_MAX).nullable() }),
    )
    .handler(({ context, input }) =>
      libraryErrors(async () => {
        let bytes: Uint8Array | null = null
        try {
          if (input.image !== null) bytes = decodeThumbnail(input.image)
        } catch (err) {
          if (err instanceof InvalidThumbnail) {
            throw new ORPCError('BAD_REQUEST', { message: err.message })
          }
          throw err
        }
        // Read under RLS first: another store's theme id never reaches storage.
        if (!(await getTheme(context.tx, input.id))) {
          throw new ORPCError('NOT_FOUND', { message: 'Theme not found' })
        }
        const { storeId } = context.scope
        if (!bytes) {
          await setThemeThumbnail(context.tx, input.id, null)
          await queueThemeScreenshot(context.themeScreenshots, { storeId, themeId: input.id })
          return { url: null }
        }
        const { storage: registry } = await storeRegistries(context.tx, storeId)
        const storage = await storageProviderFor(context.tx, storeId, registry, settingsSecret())
        const url = await uploadThumbnail(storage, { storeId, themeId: input.id, bytes })
        await setThemeThumbnail(context.tx, input.id, url)
        return { url }
      }),
    ),

  /** Making a theme live is its own permission, as Shopify separates edit and publish. */
  publish: can(permissions.ONLINE_STORE_PUBLISH)
    .input(IdInput)
    .handler(({ context, input }) =>
      libraryErrors(async () => {
        const wasLive = (await getTheme(context.tx, input.id))?.role === 'main'
        const live = await publishTheme(context.tx, input.id)
        // Publishing the theme that is already live changes nothing, so it adds no version.
        if (!wasLive) {
          await snapshotTheme(context.tx, context.scope.storeId, {
            themeId: live.id,
            reason: 'publish',
            by: savedBy(context),
          })
        }
        // The Themes page's picture of the live theme, taken in a real browser by the worker.
        await queueThemeScreenshot(context.themeScreenshots, {
          storeId: context.scope.storeId,
          themeId: live.id,
        })
        return presentOne(context.tx, context.scope.storeId, live)
      }),
    ),

  delete: can(permissions.ONLINE_STORE_WRITE)
    .input(IdInput)
    .handler(({ context, input }) =>
      libraryErrors(async () => {
        await deleteTheme(context.tx, input.id)
        return { ok: true as const }
      }),
    ),
}
