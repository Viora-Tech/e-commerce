/** SOURCE OF TRUTH: the Koomerce theme file — WHAT: the zip "Download theme file" makes and "Upload theme" reads: its manifest, its other entries and their shapes / WHY: the writer, the reader and the upload screen must agree, and an uploaded zip is untrusted, so every part has a schema here. Browser safe */
import { z } from 'zod'
import { TEMPLATE_SUFFIX } from '../theme/templates-data'

/**
 * What a theme file holds:
 *
 *   koomerce-theme.json   the manifest (first in the zip, so the browser can recognise it)
 *   settings.json         Theme settings: colours, fonts, app embeds, custom CSS, section packs
 *   templates/<key>.json  each template (`home`, `page.about`): saved sections, and the draft
 *   files/<path>          the theme's own files, byte for byte (a theme that came from Shopify)
 *   drafts/<path>         Edit code saves of those files that are not published yet
 *   import.json           that theme's Shopify settings and import report
 *
 * It names no shop and no theme by id. A theme's link to one of its own files carries the
 * theme's id, so it is written with `THIS_THEME_ASSETS` and gets the new theme's id.
 */
export const THEME_FILE_MANIFEST = 'koomerce-theme.json'
export const THEME_FILE_FORMAT = 'koomerce-theme'
export const THEME_FILE_VERSION = 1

/** Where the storefront serves a theme's own pictures and styles: `/theme-assets/<theme>/<file>`. */
export const THEME_ASSETS_PATH = '/theme-assets/'
export const THIS_THEME_ASSETS = `${THEME_ASSETS_PATH}this-theme/`

/** Pages, products and so on that used one of the theme's alternate templates, by handle. */
const AssignmentSchema = z.strictObject({
  kind: z.enum(['product', 'collection', 'page', 'blog', 'article']),
  suffix: z.string().min(1).regex(TEMPLATE_SUFFIX),
  handles: z.array(z.string().max(300)).max(200),
})
export type ThemeFileAssignment = z.infer<typeof AssignmentSchema>

/** Strict: a manifest with anything else in it (a shop id, say) is not ours. */
export const ThemeFileManifestSchema = z.strictObject({
  format: z.literal(THEME_FILE_FORMAT),
  version: z.literal(THEME_FILE_VERSION),
  name: z.string().trim().min(1).max(50),
  exportedAt: z.iso.datetime(),
  /** How many of each the zip holds, so a zip with parts missing is refused. */
  counts: z.strictObject({
    templates: z.number().int().min(0),
    files: z.number().int().min(0),
    drafts: z.number().int().min(0),
  }),
  /** For the reader of the file: who used each alternate template. Uploading assigns nothing. */
  assignments: z.array(AssignmentSchema).max(500),
})
export type ThemeFileManifest = z.infer<typeof ThemeFileManifestSchema>

export const ThemeFileTemplateSchema = z.strictObject({
  sections: z.unknown(),
  draft: z.unknown().optional(),
})

const words = z.array(z.string().max(500)).max(2000)
const count = z.number().int().min(0)
const counts = z.strictObject({
  imported: count,
  replaced: count,
  unavailable: count,
  unsupported: count,
})

/** The Shopify import report (`ImportReport`), as the report page draws it. */
const ReportSchema = z.strictObject({
  version: z.literal(1),
  themeName: z.string().max(200),
  themeVersion: z.string().max(100),
  themeAuthor: z.string().max(200),
  imported: counts,
  all: counts,
  sections: z
    .array(
      z.strictObject({
        type: z.string().max(200),
        name: z.string().max(200),
        status: z.enum(['imported', 'replaced', 'unavailable', 'unsupported']),
        reasons: z.array(z.string().max(60)).max(60),
        usedIn: words,
        error: z.string().max(2000).optional(),
      }),
    )
    .max(2000),
  templates: z
    .array(z.strictObject({ name: z.string().max(200), status: z.enum(['imported', 'ours']) }))
    .max(2000),
  swaps: z.array(z.string().max(60)).max(60),
  images: z.strictObject({
    copied: count,
    videosCopied: count,
    failed: words,
    skippedNoHost: count,
  }),
  skippedFiles: words,
  missing: z.strictObject({ menus: words, collections: words, products: words, blogs: words }),
  videos: words,
})

/** `theme_import` without its ids: set only for a theme that came from Shopify. */
export const ThemeFileImportSchema = z.strictObject({
  fileName: z.string().max(200),
  themeInfo: z.strictObject({
    name: z.string().max(200).optional(),
    version: z.string().max(100).optional(),
    author: z.string().max(200).optional(),
    shopifyHost: z.string().max(200).nullish(),
  }),
  settings: z.record(z.string().max(200), z.unknown()),
  report: ReportSchema,
})
export type ThemeFileImport = z.infer<typeof ThemeFileImportSchema>

/**
 * What a theme points at that this shop does not have, worked out again each time, so the list
 * gets shorter as the merchant adds things. Handles, names and addresses, never ids.
 */
export type ThemeNeeds = {
  menus: string[]
  collections: string[]
  products: string[]
  blogs: string[]
  pages: string[]
  /** Alternate templates nothing in this shop uses yet (`page.about`). */
  unusedTemplates: string[]
  /** Apps whose blocks or widgets the theme draws and this shop has not installed, by name. */
  apps: string[]
  /** Connected settings (custom fields, content types) this shop cannot fill, in plain words. */
  sources: string[]
  /** Pictures and videos that cannot load here: kept on a computer, or in another theme. */
  brokenMedia: string[]
  /** Pictures and videos that load, from an address that is not in this shop's own Files. */
  mediaElsewhere: string[]
}
