/** SOURCE OF TRUTH: theme file tests — WHAT: a theme downloaded from one shop and uploaded to another is the same theme (templates, drafts, settings, files byte for byte), unpublished, and leaves every other theme alone; bad zips are refused in plain words; what the shop lacks is listed / WHY: this file is how a theme moves from a computer to the live shop */
import {
  createDb,
  media,
  navigationMenu,
  page,
  type StoreTx,
  store,
  theme,
  themeFile,
  themeImport,
  themeTemplate,
  withStore,
} from '@commerce/db'
import { resetDb } from '@commerce/db/test'
import { MemoryStorageProvider } from '@commerce/storage'
import { and, eq } from 'drizzle-orm'
import { strFromU8, strToU8, unzipSync, zipSync } from 'fflate'
import { afterAll, beforeEach, describe, expect, it } from 'vitest'
import { fixtureThemeZip, PNG_1X1 } from '../../test/theme-import-fixture'
import { duplicateTheme, ensureMainTheme, updateThemeSettings } from '../theme/library'
import { defaultTheme } from '../theme/schema'
import { loadThemeBundle, themeAssetFile } from '../theme-import/bundle-store'
import { importShopifyTheme } from '../theme-import/import'
import { exportThemeFile } from './export'
import { THEME_FILE_MANIFEST } from './format'
import { themeNeeds } from './needs'
import { isThemeFile, readThemeFile } from './read'
import { uploadThemeFile } from './upload'

const owner = createDb(process.env.DATABASE_URL_OWNER as string)
const app = createDb(process.env.DATABASE_URL as string)

afterAll(async () => {
  await owner.$client.end()
  await app.$client.end()
})

beforeEach(async () => {
  await resetDb(owner)
})

async function seedStore() {
  const [s] = await owner
    .insert(store)
    .values({ slug: `s${Math.random().toString(36).slice(2, 8)}`, name: 'Shop' })
    .returning()
  if (!s) throw new Error('seed')
  return s.id
}

const inStore = <T>(storeId: string, fn: (tx: StoreTx) => Promise<T>) => withStore(app, storeId, fn)

const CDN = 'https://cdn.example/stores/a/media'

/** A store with an imported theme that has native pages, drafts, a picture file and a logo. */
async function shopWithTheme() {
  const storeId = await seedStore()
  await inStore(storeId, (tx) => ensureMainTheme(tx, storeId))
  const { themeId } = await inStore(storeId, (tx) =>
    importShopifyTheme(
      tx,
      storeId,
      { zip: fixtureThemeZip(), fileName: 'fixture.zip' },
      { storage: new MemoryStorageProvider() },
    ),
  )
  const [logo] = await owner
    .insert(media)
    .values({ storeId, key: 'logo', url: `${CDN}/logo.png`, contentType: 'image/png' })
    .returning()
  await inStore(storeId, (tx) =>
    updateThemeSettings(tx, themeId, {
      ...defaultTheme,
      customCss: '.a > .b { color: red; }',
      appEmbeds: { 'reviews/FloatingTab': { enabled: true, settings: { label: 'Stars ★' } } },
      brand: { ...defaultTheme.brand, logo: { mediaId: logo?.id, url: `${CDN}/logo.png` } },
    }),
  )
  await owner.insert(themeFile).values({
    storeId,
    themeId,
    path: 'assets/card.png',
    body: Buffer.from(PNG_1X1).toString('base64'),
    encoding: 'base64',
    contentType: 'image/png',
    size: PNG_1X1.byteLength,
    checksum: 'x',
  })
  await owner
    .update(themeFile)
    .set({ draftBody: 'body { margin: 1rem; } /* ₹ */' })
    .where(and(eq(themeFile.themeId, themeId), eq(themeFile.path, 'assets/base.css')))
  const about = {
    root: { props: { title: 'About' } },
    content: [
      {
        type: 'KitSection',
        props: {
          id: 'k1',
          content: [
            { type: 'BlocksMenu', props: { id: 'm1', menu: 'top-nav' } },
            { type: 'BlocksProductCard', props: { id: 'p1', productHandle: 'mouse-x' } },
            { type: 'BlocksImage', props: { id: 'i1', url: `${CDN}/hero.jpg?v=1` } },
            {
              type: 'BlocksImage',
              props: { id: 'i2', url: 'http://localhost:3200/uploads/a.png' },
            },
            {
              type: 'KitSocialPost',
              props: { id: 's1', url: `/theme-assets/${themeId}/card.png` },
            },
            { type: 'BlocksText', props: { id: 't1', body: '<a href="/pages/faq">FAQ</a>' } },
            {
              type: 'KitSection',
              props: { id: 'h1', _hidden: true, collection: 'hidden-collection' },
            },
          ],
        },
      },
    ],
    zones: {},
  }
  await owner.insert(themeTemplate).values({
    storeId,
    themeId,
    template: 'page',
    suffix: 'about',
    sections: about,
    draft: { ...about, root: { props: { title: 'About us' } } },
  })
  await owner
    .insert(page)
    .values({ storeId, handle: 'our-story', title: 'Our story', templateSuffix: 'about', data: {} })
  return { storeId, themeId }
}

const rowsOf = async (themeId: string) => {
  const templates = await owner
    .select({
      template: themeTemplate.template,
      suffix: themeTemplate.suffix,
      sections: themeTemplate.sections,
      draft: themeTemplate.draft,
    })
    .from(themeTemplate)
    .where(eq(themeTemplate.themeId, themeId))
    .orderBy(themeTemplate.template, themeTemplate.suffix)
  const files = await owner
    .select({
      path: themeFile.path,
      body: themeFile.body,
      draftBody: themeFile.draftBody,
      encoding: themeFile.encoding,
      contentType: themeFile.contentType,
      size: themeFile.size,
    })
    .from(themeFile)
    .where(eq(themeFile.themeId, themeId))
    .orderBy(themeFile.path)
  const [row] = await owner.select().from(theme).where(eq(theme.id, themeId))
  const [record] = await owner.select().from(themeImport).where(eq(themeImport.themeId, themeId))
  return { templates, files, row, record }
}

/** Two copies of a theme, compared with each one's own id taken out of its file links. */
const withoutId = (value: unknown, themeId: string) =>
  JSON.parse(JSON.stringify(value).replaceAll(themeId, 'THEME'))

const download = (storeId: string, themeId: string) =>
  inStore(storeId, (tx) => exportThemeFile(tx, storeId, themeId))

describe('a theme file', () => {
  it('moves a theme to another shop: same templates, drafts, settings and files', async () => {
    const a = await shopWithTheme()
    const b = await seedStore()
    const live = await inStore(b, (tx) => ensureMainTheme(tx, b))
    const before = await rowsOf(a.themeId)

    const file = await download(a.storeId, a.themeId)
    expect(file.name).toBe('fixture-imported-theme.zip')
    expect(isThemeFile(file.bytes)).toBe(true)
    const result = await inStore(b, (tx) => uploadThemeFile(tx, b, file.bytes, 'Asha'))
    const after = await rowsOf(result.themeId)

    expect(result.name).toBe('Fixture (imported)')
    expect(after.row).toMatchObject({ storeId: b, role: 'unpublished', updatedBy: 'Asha' })
    expect(withoutId(after.templates, result.themeId)).toEqual(
      withoutId(before.templates, a.themeId),
    )
    expect(after.files).toEqual(before.files)
    expect(after.files.length).toBeGreaterThan(10)
    // The logo keeps its picture but not the other shop's file id.
    const brand = { logo: { url: `${CDN}/logo.png`, mediaId: 'not-in-files' } }
    expect(after.row?.settings).toEqual({
      ...(before.row?.settings as object),
      brand: { ...defaultTheme.brand, ...brand },
    })
    expect(after.record?.settings).toEqual(before.record?.settings)
    expect(after.record?.themeInfo).toEqual(before.record?.themeInfo)

    // The theme's own picture is served from the new theme.
    expect(JSON.stringify(after.templates)).toContain(`/theme-assets/${result.themeId}/card.png`)
    const picture = await inStore(b, (tx) => themeAssetFile(tx, result.themeId, 'card.png'))
    expect(picture?.body).toEqual(PNG_1X1)
    expect(await inStore(b, (tx) => loadThemeBundle(tx, result.themeId))).not.toBeNull()

    // Nothing else moved: the live theme here, and the theme it came from.
    const [stillLive] = await owner.select().from(theme).where(eq(theme.id, live.id))
    expect(stillLive).toMatchObject({ role: 'main', updatedAt: live.updatedAt })
    expect(await rowsOf(a.themeId)).toEqual(before)
  })

  it('holds no id of the shop, the theme or its rows, and says who used each template', async () => {
    const a = await shopWithTheme()
    const { bytes } = await download(a.storeId, a.themeId)
    const text = Object.entries(unzipSync(bytes))
      .filter(([name]) => !name.endsWith('.png'))
      .map(([, b]) => strFromU8(b))
      .join('\n')
    expect(text).not.toContain(a.storeId)
    expect(text).not.toContain(a.themeId)
    expect(readThemeFile(bytes).manifest.assignments).toEqual([
      { kind: 'page', suffix: 'about', handles: ['our-story'] },
    ])
  })

  it('keeps the pictures of a theme made with Duplicate', async () => {
    const a = await shopWithTheme()
    const copy = await inStore(a.storeId, (tx) => duplicateTheme(tx, a.storeId, a.themeId))
    const { bytes } = await download(a.storeId, copy.id)
    const result = await inStore(a.storeId, (tx) => uploadThemeFile(tx, a.storeId, bytes))
    const { templates } = await rowsOf(result.themeId)
    expect(JSON.stringify(templates)).toContain(`/theme-assets/${result.themeId}/card.png`)
    expect(JSON.stringify(templates)).not.toContain(a.themeId)
  })

  it('is not available for another shop’s theme', async () => {
    const a = await shopWithTheme()
    const b = await seedStore()
    await expect(download(b, a.themeId)).rejects.toThrow('Theme not found')
    await expect(inStore(b, (tx) => themeNeeds(tx, b, a.themeId))).rejects.toThrow(
      'Theme not found',
    )
  })
})

describe('what is missing after an upload', () => {
  it('lists what this shop lacks, and gets shorter as it is added', async () => {
    const a = await shopWithTheme()
    const b = await seedStore()
    const { bytes } = await download(a.storeId, a.themeId)
    const { themeId } = await inStore(b, (tx) => uploadThemeFile(tx, b, bytes))
    const needs = () => inStore(b, (tx) => themeNeeds(tx, b, themeId))

    expect(await needs()).toEqual({
      menus: ['main-menu', 'top-nav'],
      collections: [],
      products: ['mouse', 'mouse-x'],
      blogs: [],
      pages: ['faq'],
      unusedTemplates: ['page.about'],
      apps: ['Reviews'],
      sources: [],
      brokenMedia: ['http://localhost:3200/uploads/a.png'],
      mediaElsewhere: [`${CDN}/hero.jpg?v=1`, `${CDN}/logo.png`],
    })

    await owner.insert(navigationMenu).values({ storeId: b, handle: 'top-nav', title: 'Top' })
    await owner
      .insert(page)
      .values({ storeId: b, handle: 'faq', title: 'FAQ', templateSuffix: 'about', data: {} })
    expect(await needs()).toMatchObject({
      menus: ['main-menu'],
      pages: [],
      unusedTemplates: [],
    })
  })
})

describe('zips that are refused', () => {
  /** A good theme file with some entries changed; undefined takes one out. */
  async function tampered(changes: Record<string, Uint8Array | string | undefined>) {
    const a = await shopWithTheme()
    const entries: Record<string, Uint8Array> = unzipSync(
      (await download(a.storeId, a.themeId)).bytes,
    )
    for (const [name, value] of Object.entries(changes)) {
      if (value === undefined) delete entries[name]
      else entries[name] = typeof value === 'string' ? strToU8(value) : value
    }
    return { zip: zipSync(entries), entries, ...a }
  }
  const manifestOf = (entries: Record<string, Uint8Array>) =>
    JSON.parse(strFromU8(entries[THEME_FILE_MANIFEST] as Uint8Array)) as Record<string, unknown>
  const withManifest = (entries: Record<string, Uint8Array>, patch: object) =>
    zipSync({
      ...entries,
      [THEME_FILE_MANIFEST]: strToU8(JSON.stringify({ ...manifestOf(entries), ...patch })),
    })

  it('a bad manifest: another format, a newer version, or a shop id in it', async () => {
    const { entries, storeId } = await tampered({})
    const read = (patch: object) => () => readThemeFile(withManifest(entries, patch))
    expect(read({ format: 'other' })).toThrow('This theme file is not valid (format')
    expect(read({ version: 2 })).toThrow('made by a newer version')
    expect(read({ storeId })).toThrow('This theme file is not valid')
    expect(() => readThemeFile(zipSync({ [THEME_FILE_MANIFEST]: strToU8('{') }))).toThrow(
      'not valid JSON',
    )
  })

  it('a path that climbs out, a file type or folder a theme cannot have', async () => {
    for (const name of [
      'files/../../etc/passwd.css',
      '/files/assets/a.css',
      'files\\assets\\a.css',
    ])
      expect(() =>
        readThemeFile(zipSync({ [THEME_FILE_MANIFEST]: strToU8('{}'), [name]: strToU8('x') })),
      ).toThrow('unsafe file name')
    const bad = async (name: string, text: string) =>
      readThemeFile((await tampered({ [name]: text })).zip)
    await expect(bad('files/assets/run.exe', 'x')).rejects.toThrow('a file a theme cannot have')
    await expect(bad('files/secrets/a.json', '{}')).rejects.toThrow('a file a theme cannot have')
    await expect(bad('templates/checkout.json', '{}')).rejects.toThrow('a page type')
  })

  it('too big: one file over 15 MB, or everything over 120 MB', async () => {
    const manifest = { [THEME_FILE_MANIFEST]: strToU8('{}') }
    expect(() =>
      readThemeFile(
        zipSync({ ...manifest, 'files/assets/a.css': new Uint8Array(16 * 1024 * 1024) }),
      ),
    ).toThrow('larger than 15 MB')
    const many = Object.fromEntries(
      Array.from({ length: 9 }, (_, i) => [
        `files/assets/${i}.css`,
        new Uint8Array(14 * 1024 * 1024),
      ]),
    )
    expect(() => readThemeFile(zipSync({ ...manifest, ...many }))).toThrow('more than 120 MB')
  }, 60_000)

  it('settings, a template or the import record that does not read', async () => {
    const bad = async (changes: Record<string, string | undefined>) =>
      readThemeFile((await tampered(changes)).zip)
    await expect(bad({ 'settings.json': '{"schemes":[]}' })).rejects.toThrow(
      'The theme settings in this zip are not valid',
    )
    await expect(bad({ 'templates/home.json': '{"sections":{"content":[{}]}}' })).rejects.toThrow(
      'holds a section that cannot be read',
    )
    await expect(
      bad({ 'templates/home.json': '{"sections":{"content":[]},"storeId":"x"}' }),
    ).rejects.toThrow('templates/home.json in this zip is not valid')
    await expect(bad({ 'import.json': '{}' })).rejects.toThrow('import.json')
    await expect(bad({ 'import.json': undefined })).rejects.toThrow('import.json is missing')
    await expect(bad({ 'files/assets/theme.js': undefined })).rejects.toThrow('not complete')
    await expect(bad({ 'files/assets/theme.js': 'a\0b' })).rejects.toThrow('damaged')
  })

  it('stores nothing when refused, and drops a script in Custom HTML', async () => {
    const b = await seedStore()
    const { entries } = await tampered({ 'settings.json': '{}' })
    await expect(inStore(b, (tx) => uploadThemeFile(tx, b, zipSync(entries)))).rejects.toThrow()
    expect(await owner.select().from(theme).where(eq(theme.storeId, b))).toEqual([])

    const html = { type: 'CustomHtml', props: { id: 'c', html: '<p>Hi</p><script>x()</script>' } }
    const { zip } = await tampered({
      'templates/home.json': JSON.stringify({ sections: { root: {}, content: [html] } }),
    })
    const home = readThemeFile(zip).templates.find((t) => t.template === 'home')
    expect(JSON.stringify(home)).toContain('<p>Hi</p>')
    expect(JSON.stringify(home)).not.toContain('script')
  })
})
