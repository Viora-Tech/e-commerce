/** SOURCE OF TRUTH: what a theme needs from its shop — WHAT: the menus, collections, products, blogs, pages, apps, custom fields, pictures and videos a theme's templates and settings point at, checked against this shop / WHY: those belong to the shop, not the theme, so they do not travel in a theme file; after an upload the merchant sees what is missing in plain words */
import { media, page, type StoreTx, themeFile, themeTemplate } from '@commerce/db'
import { and, eq, inArray, like } from 'drizzle-orm'
import { APP_CATALOGUE_DATA } from '../apps/catalogue.generated'
import { storeAppsSettings } from '../apps/store-apps'
import { assertTemplateBindings, InvalidBindings } from '../dynamic-sources/service'
import { getTheme, ThemeLibraryError } from '../theme/library'
import { templateAssignments } from '../theme/template-assignments'
import {
  ALTERNATE_KINDS,
  type AlternateKind,
  parseTemplateData,
  type TemplateData,
} from '../theme/templates-data'
import { themeImportFor } from '../theme-import/bundle-store'
import { blocksFromProps, LIQUID_SECTION, settingsFromProps } from '../theme-import/fields'
import { missingHandles, type Wanted } from '../theme-import/import-report'
import {
  extractSchema,
  parseThemeJson,
  type ShopifySectionSchema,
  type ShopifySetting,
} from '../theme-import/schema'
import { THEME_ASSETS_PATH, type ThemeNeeds } from './format'

type Found = Wanted & { pages: Set<string>; apps: Set<string>; media: Set<string> }

type List = keyof Wanted

const HANDLE = /^[a-z0-9][a-z0-9_-]{0,254}$/i
/** `/collections/mice` on its own or inside a block's HTML. */
const LINK = /(?:^|["'\s(=])\/(collections|products|blogs|pages)\/([a-z0-9][a-z0-9_-]*)/gi
/** A picture or video address, with or without a host. */
const MEDIA =
  /(?:https?:\/\/|\/)[^\s"'<>()\\]+\.(?:png|jpe?g|gif|webp|avif|svg|mp4|webm|mov)(?:\?[^\s"'<>()\\]*)?/gi
/** An app's own block or widget: `reviews/FloatingTab`. */
const APP_TYPE = /^([a-z0-9][a-z0-9-]*)\/[A-Z]\w*$/

/** What one of our own sections' settings picks, by the setting's name (`productHandle`, `menu`). */
function pickedBy(key: string, listKey: string): List | null {
  if (/^(main|footer|header)?menu(handle)?$/i.test(key)) return 'menus'
  if (/collection(handle)?s?$/i.test(key)) return 'collections'
  if (/product(handle)?s?$/i.test(key)) return 'products'
  if (/^blog(handle)?$/i.test(key)) return 'blogs'
  // `handle` in a list: a brand or collection tile names a collection, the rest name a product.
  if (key === 'handle') return /collection|brand/i.test(listKey) ? 'collections' : 'products'
  return null
}

/** What an imported section's setting picks: its schema says so exactly. */
const PICKER_TYPES: Record<string, List> = {
  link_list: 'menus',
  collection: 'collections',
  collection_list: 'collections',
  product: 'products',
  product_list: 'products',
  blog: 'blogs',
}

/** Handles in a value: one, a list, or a typed list (`preorder, holidays-sale`). */
function addHandles(value: unknown, into: Set<string>) {
  // A setting connected to the page being shown (`{{ closest.product }}`) is no handle either.
  for (const v of Array.isArray(value) ? value : [value]) {
    if (typeof v !== 'string') continue
    for (const handle of v.split(',').map((h) => h.trim())) {
      if (HANDLE.test(handle)) into.add(handle)
    }
  }
}

function fromSchema(
  settings: ShopifySetting[] | undefined,
  values: Record<string, unknown>,
  found: Found,
) {
  for (const s of settings ?? []) {
    const list = PICKER_TYPES[s.type]
    if (list && s.id) addHandles(values[s.id], found[list])
  }
}

/** Every text in a value: its links and media, and what it picks. Hidden blocks are left alone. */
function walk(value: unknown, found: Found, native: boolean, key = '', listKey = '') {
  if (typeof value === 'string') {
    for (const [, kind, handle] of value.matchAll(LINK)) {
      if (kind && handle) found[kind.toLowerCase() as List | 'pages'].add(handle)
    }
    for (const [url] of value.matchAll(MEDIA)) found.media.add(url)
    const list = native ? pickedBy(key, listKey) : null
    if (list) addHandles(value, found[list])
  } else if (Array.isArray(value)) {
    for (const v of value) walk(v, found, native, key, key)
  } else if (value && typeof value === 'object') {
    const node = value as Record<string, unknown>
    if ((node.props as { _hidden?: unknown } | undefined)?._hidden === true) return
    const app = node.props && typeof node.type === 'string' ? APP_TYPE.exec(node.type)?.[1] : null
    if (app) found.apps.add(app)
    for (const [k, v] of Object.entries(node)) walk(v, found, native, k, listKey)
  }
}

/** What one template points at. `schemas` are the theme's own (imported) sections. */
function fromTemplate(
  data: TemplateData,
  schemas: Map<string, ShopifySectionSchema | null>,
  found: Found,
) {
  for (const section of data.content) {
    if (section.type !== LIQUID_SECTION) {
      walk(section, found, true)
      continue
    }
    if (section.props._hidden === true) continue
    walk(section.props, found, false)
    const schema = schemas.get(String(section.props.sectionType))
    fromSchema(schema?.settings, settingsFromProps(section.props, schema), found)
    for (const block of blocksFromProps(section.props)) {
      if (block.disabled) continue
      const own = schema?.blocks?.find((b) => b.type === block.type)
      fromSchema(own?.settings, block.settings, found)
    }
  }
}

const sorted = (values: Iterable<string>) => [...new Set(values)].sort()

/** An address only the computer (or office network) it was made on can open. */
const isLocal = (url: string) =>
  /^https?:\/\/(localhost|127\.|10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.|\[?::1)/i.test(url)

const withoutQuery = (url: string) => url.split('?')[0] ?? url

/** Splits the media into what cannot load here and what loads from outside this shop's Files. */
async function checkMedia(
  tx: StoreTx,
  themeId: string,
  urls: Set<string>,
): Promise<Pick<ThemeNeeds, 'brokenMedia' | 'mediaElsewhere'>> {
  const rows = await tx
    .select({ path: themeFile.path })
    .from(themeFile)
    .where(and(eq(themeFile.themeId, themeId), like(themeFile.path, 'assets/%')))
  const assets = new Set(
    rows.map((f) => `${THEME_ASSETS_PATH}${themeId}/${f.path.slice('assets/'.length)}`),
  )
  const broken: string[] = []
  const web: string[] = []
  for (const url of urls) {
    if (url.startsWith(THEME_ASSETS_PATH)) {
      if (!assets.has(withoutQuery(url))) broken.push(url)
    } else if (isLocal(url) || url.startsWith('/uploads/')) broken.push(url)
    else if (/^https?:/i.test(url)) web.push(url)
  }
  const have = new Set<string>()
  if (web.length) {
    const found = await tx
      .select({ url: media.url })
      .from(media)
      .where(inArray(media.url, sorted(web.flatMap((u) => [u, withoutQuery(u)]))))
    for (const r of found) have.add(r.url)
  }
  return {
    brokenMedia: sorted(broken),
    mediaElsewhere: sorted(web.filter((u) => !have.has(u) && !have.has(withoutQuery(u)))),
  }
}

/** Custom fields and content types the theme's connected settings read and this shop lacks. */
async function missingSources(
  tx: StoreTx,
  templates: { template: string; data: TemplateData }[],
): Promise<string[]> {
  try {
    await assertTemplateBindings(tx, templates)
    return []
  } catch (err) {
    if (err instanceof InvalidBindings) return sorted(err.problems)
    throw err
  }
}

/** What this theme (saved and draft) points at that this shop does not have. */
export async function themeNeeds(
  tx: StoreTx,
  storeId: string,
  themeId: string,
): Promise<ThemeNeeds> {
  const own = await getTheme(tx, themeId)
  if (!own) throw new ThemeLibraryError('THEME_NOT_FOUND', 'Theme not found')
  const rows = await tx
    .select({
      template: themeTemplate.template,
      suffix: themeTemplate.suffix,
      sections: themeTemplate.sections,
      draft: themeTemplate.draft,
    })
    .from(themeTemplate)
    .where(eq(themeTemplate.themeId, themeId))
    .orderBy(themeTemplate.template, themeTemplate.suffix)
  const code = await tx
    .select({ path: themeFile.path, body: themeFile.body })
    .from(themeFile)
    .where(and(eq(themeFile.themeId, themeId), like(themeFile.path, 'sections/%.liquid')))
  const schemas = new Map(
    code.map((f) => [f.path.slice('sections/'.length, -'.liquid'.length), extractSchema(f.body)]),
  )

  const uses: Found = {
    menus: new Set(),
    collections: new Set(),
    products: new Set(),
    blogs: new Set(),
    pages: new Set(),
    apps: new Set(),
    media: new Set(),
  }
  const templates = rows.flatMap((r) =>
    [r.sections, r.draft].flatMap((raw) => {
      const data = parseTemplateData(raw)
      return data ? [{ template: r.template, data }] : []
    }),
  )
  for (const t of templates) fromTemplate(t.data, schemas, uses)
  walk(own.settings.brand, uses, false)
  for (const [type, embed] of Object.entries(own.settings.appEmbeds)) {
    const app = type.split('/')[0]
    if (embed.enabled && app) uses.apps.add(app)
  }
  const record = await themeImportFor(tx, themeId)
  if (record) {
    walk(record.settings, uses, false)
    const [file] = await tx
      .select({ body: themeFile.body })
      .from(themeFile)
      .where(and(eq(themeFile.themeId, themeId), eq(themeFile.path, 'config/settings_schema.json')))
    const groups = parseThemeJson<{ settings?: ShopifySetting[] }[]>(file?.body ?? '[]')
    if (Array.isArray(groups)) {
      for (const g of groups) fromSchema(g.settings, record.settings, uses)
    }
  }

  const pages = uses.pages.size
    ? await tx
        .select({ handle: page.handle })
        .from(page)
        .where(inArray(page.handle, [...uses.pages]))
    : []
  const havePages = new Set(pages.map((p) => p.handle))
  const assigned = await templateAssignments(tx)
  const installed = new Set((await storeAppsSettings(tx, storeId)).installed)
  return {
    ...(await missingHandles(tx, uses)),
    pages: sorted([...uses.pages].filter((h) => !havePages.has(h))),
    unusedTemplates: rows.flatMap((r) => {
      if (!r.suffix || !(ALTERNATE_KINDS as readonly string[]).includes(r.template)) return []
      return assigned[r.template as AlternateKind][r.suffix] ? [] : [`${r.template}.${r.suffix}`]
    }),
    apps: sorted(
      APP_CATALOGUE_DATA.filter((a) => uses.apps.has(a.id) && !installed.has(a.id)).map(
        (a) => a.name,
      ),
    ),
    sources: await missingSources(tx, templates),
    ...(await checkMedia(tx, themeId, uses.media)),
  }
}
