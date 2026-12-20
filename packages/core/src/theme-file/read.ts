/** SOURCE OF TRUTH: reading an uploaded theme file — WHAT: the zip checked as untrusted input (size and file limits, safe paths, every template, the settings and every file's type) into rows ready to store, or a message the merchant can act on / WHY: anyone can edit a zip; nothing in it is trusted, and a bad part refuses the whole file. No database */
import { createHash } from 'node:crypto'
import type { z } from 'zod'
import { bindingProblems } from '../dynamic-sources/format'
import { sanitizeTemplateEmbeds } from '../theme/embeds'
import { type Theme, ThemeSchema } from '../theme/schema'
import {
  isTemplateKey,
  parseTemplateData,
  type TemplateData,
  type TemplateKey,
} from '../theme/templates-data'
import { parseOwnThemePacks, withOwnThemePacks } from '../theme/theme-packs'
import {
  inThemeFolder,
  safeThemePath,
  ThemeArchiveProblem,
  themeContentType,
  type UnpackedZip,
  unpackZip,
  zipHasFile,
} from '../theme-import/archive'
import { ThemeImportError } from '../theme-import/import'
import {
  THEME_FILE_FORMAT,
  THEME_FILE_MANIFEST,
  THEME_FILE_VERSION,
  type ThemeFileImport,
  ThemeFileImportSchema,
  type ThemeFileManifest,
  ThemeFileManifestSchema,
  ThemeFileTemplateSchema,
} from './format'

type ReadTemplate = {
  template: TemplateKey
  suffix: string
  sections: TemplateData
  draft: TemplateData | null
}

type ReadFile = {
  path: string
  body: string
  draftBody: string | null
  encoding: 'utf8' | 'base64'
  contentType: string
  size: number
  checksum: string
}

export type ReadThemeFile = {
  manifest: ThemeFileManifest
  /** Theme settings with the theme's own section packs beside them, as `theme.settings` keeps them. */
  settings: Theme
  templates: ReadTemplate[]
  files: ReadFile[]
  imported: ThemeFileImport | null
}

const refuse = (message: string) => new ThemeImportError('THEME_IMPORT_INVALID', message)

/** A name from the zip, short enough for a message. */
const shown = (name: string) => name.slice(0, 200)

/** Whether an uploaded zip is one of ours (it has the manifest) rather than Shopify's. */
export const isThemeFile = (zip: Uint8Array): boolean => zipHasFile(zip, THEME_FILE_MANIFEST)

/** Text exactly as it was: no byte order mark dropped, and bytes that are not UTF-8 refused. */
function textOf(bytes: Uint8Array, name: string): string {
  const damaged = () => refuse(`${shown(name)} in this zip is damaged. Download the theme again.`)
  let text: string
  try {
    text = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes)
  } catch {
    throw damaged()
  }
  // Postgres cannot store a NUL, and no theme file has one.
  if (text.includes('\0')) throw damaged()
  return text
}

/** The largest settings, template or import document; the biggest real one is about 0.4 MB. */
const JSON_MAX_BYTES = 5 * 1024 * 1024

function jsonOf(bytes: Uint8Array, name: string): unknown {
  if (bytes.byteLength > JSON_MAX_BYTES) throw refuse(`${shown(name)} in this zip is too large.`)
  const text = textOf(bytes, name)
  // A NUL written as an escape, which jsonb refuses too.
  if (/\\u0000/.test(text)) {
    throw refuse(`${shown(name)} in this zip is damaged. Download the theme again.`)
  }
  try {
    return JSON.parse(text)
  } catch {
    throw refuse(`${shown(name)} in this zip is not valid JSON.`)
  }
}

/** `fonts.body: Invalid option`, the first thing wrong. */
function firstIssue(error: z.ZodError): string {
  const issue = error.issues[0]
  return issue ? `${issue.path.join('.') || 'file'}: ${issue.message}` : 'unknown problem'
}

/** The manifest, with its own message for a file from a newer version. */
function readManifest(bytes: Uint8Array): ThemeFileManifest {
  const raw = jsonOf(bytes, THEME_FILE_MANIFEST)
  const head = (raw && typeof raw === 'object' ? raw : {}) as {
    format?: unknown
    version?: unknown
  }
  if (
    head.format === THEME_FILE_FORMAT &&
    typeof head.version === 'number' &&
    head.version > THEME_FILE_VERSION
  ) {
    throw refuse('This theme file was made by a newer version and cannot be uploaded here yet.')
  }
  const parsed = ThemeFileManifestSchema.safeParse(raw)
  if (!parsed.success) {
    throw refuse(
      `This theme file is not valid (${firstIssue(parsed.error)}). Download the theme again and upload the zip without changing it.`,
    )
  }
  return parsed.data
}

/** One copy of a template, checked as Customize's save checks it; nothing is dropped quietly. */
function readTemplateData(raw: unknown, template: TemplateKey, name: string): TemplateData {
  const parsed = parseTemplateData(raw)
  const source = raw as { content?: unknown[]; zones?: unknown } | null
  if (!parsed || parsed.content.length !== source?.content?.length) {
    throw refuse(`${shown(name)} in this zip holds a section that cannot be read.`)
  }
  const { zones } = source
  const data: TemplateData = {
    ...parsed,
    ...(zones && typeof zones === 'object' && !Array.isArray(zones)
      ? { zones: zones as Record<string, unknown> }
      : {}),
  }
  // Custom HTML goes through the embed allow-list, so an uploaded theme never stores a script there.
  const clean = sanitizeTemplateEmbeds(data)
  const problems = bindingProblems(clean, template)
  if (problems.length) {
    throw refuse(`${shown(name)} in this zip cannot be used: ${problems.join('. ')}`)
  }
  return clean
}

/** One of the theme's own files: only the folders and file types a theme has. */
function readFile(path: string, bytes: Uint8Array): ReadFile {
  const type = themeContentType(path)
  if (!inThemeFolder(path) || !type || path.length > 300) {
    throw refuse(`This zip holds a file a theme cannot have: ${shown(path)}`)
  }
  return {
    path,
    body: type.text ? textOf(bytes, path) : Buffer.from(bytes).toString('base64'),
    draftBody: null,
    encoding: type.text ? 'utf8' : 'base64',
    contentType: type.type,
    size: bytes.byteLength,
    checksum: createHash('sha256').update(bytes).digest('hex').slice(0, 16),
  }
}

/** Every entry under its own plain name; one unsafe, repeated or unreadable entry refuses the zip. */
function safeEntries(zip: Uint8Array): Map<string, Uint8Array> {
  let unpacked: UnpackedZip
  try {
    unpacked = unpackZip(zip)
  } catch (err) {
    if (err instanceof ThemeArchiveProblem) throw refuse(err.message)
    throw err
  }
  const [tooBig] = unpacked.tooBig
  if (tooBig) throw refuse(`A file in this zip is larger than 15 MB: ${shown(tooBig)}`)
  const [repeated] = unpacked.repeated
  if (repeated) throw refuse(`This zip lists a file twice: ${shown(repeated)}`)
  const entries = new Map<string, Uint8Array>()
  for (const [name, bytes] of unpacked.entries) {
    // Our own zips hold only plain paths, so a name that needs cleaning was not made by us.
    if (safeThemePath(name) !== name) {
      throw refuse(`This zip holds an unsafe file name: ${shown(name)}`)
    }
    if (!bytes) throw refuse(`${shown(name)} in this zip is damaged. Download the theme again.`)
    entries.set(name, bytes)
  }
  return entries
}

function readTemplate(name: string, bytes: Uint8Array): ReadTemplate {
  const m = /^templates\/([a-z_]+)(?:\.([a-z0-9-]{1,40}))?\.json$/.exec(name)
  const template = m?.[1] ?? ''
  if (!isTemplateKey(template)) {
    throw refuse(`This zip holds a page type themes do not have: ${shown(name)}`)
  }
  const row = ThemeFileTemplateSchema.safeParse(jsonOf(bytes, name))
  if (!row.success) throw refuse(`${name} in this zip is not valid (${firstIssue(row.error)}).`)
  const { sections, draft } = row.data
  return {
    template,
    suffix: m?.[2] ?? '',
    sections: readTemplateData(sections, template, name),
    draft: draft == null ? null : readTemplateData(draft, template, name),
  }
}

/** The whole zip, checked. Throws `ThemeImportError` with words for the merchant. */
export function readThemeFile(zip: Uint8Array): ReadThemeFile {
  const entries = safeEntries(zip)
  const need = (name: string): Uint8Array => {
    const bytes = entries.get(name)
    if (!bytes) throw refuse(`This theme file is not complete: ${name} is missing.`)
    return bytes
  }

  const manifest = readManifest(need(THEME_FILE_MANIFEST))
  const rawSettings = jsonOf(need('settings.json'), 'settings.json')
  const settings = ThemeSchema.safeParse(rawSettings)
  if (!settings.success) {
    throw refuse(`The theme settings in this zip are not valid (${firstIssue(settings.error)}).`)
  }

  const templates: ReadTemplate[] = []
  const files = new Map<string, ReadFile>()
  const drafts: [string, Uint8Array][] = []
  for (const [name, bytes] of entries) {
    if (name.startsWith('files/')) {
      const path = name.slice('files/'.length)
      files.set(path, readFile(path, bytes))
    } else if (name.startsWith('drafts/')) drafts.push([name.slice('drafts/'.length), bytes])
    else if (name.startsWith('templates/')) templates.push(readTemplate(name, bytes))
  }
  for (const [path, bytes] of drafts) {
    const file = files.get(path)
    if (file?.encoding !== 'utf8') {
      throw refuse(`This zip holds a draft of a file it does not have: ${shown(path)}`)
    }
    file.draftBody = textOf(bytes, path)
  }
  const { counts } = manifest
  if (
    counts.templates !== templates.length ||
    counts.files !== files.size ||
    counts.drafts !== drafts.length
  ) {
    throw refuse(
      'This theme file is not complete: some of its parts are missing. Download the theme again.',
    )
  }

  let imported: ThemeFileImport | null = null
  if (files.size > 0 || entries.has('import.json')) {
    const parsed = ThemeFileImportSchema.safeParse(jsonOf(need('import.json'), 'import.json'))
    if (!parsed.success) {
      throw refuse(`import.json in this zip is not valid (${firstIssue(parsed.error)}).`)
    }
    imported = parsed.data
  }

  return {
    manifest,
    settings: withOwnThemePacks(settings.data, parseOwnThemePacks(rawSettings)),
    templates,
    files: [...files.values()],
    imported,
  }
}
