#!/usr/bin/env bun
/**
 * Puts a saved copy of Waimers' real live theme ("Glide - revamp", shown as "Zero Drift") on the
 * LOCAL database as an unpublished theme, so `shot-diff.ts` holds the native draft to what
 * shoppers see today. The copy starts as a duplicate of "Glide (imported)", which brings the
 * binary files the saved copy lacks; its text files, templates and settings are then replaced.
 *
 * Writes only that one theme, and running it again refreshes it. Refuses any database that is not
 * on localhost, and refuses to touch a published theme. Dry run unless `--apply` is given.
 *
 *   bun run --env-file=.env scripts/waimers-native/import-live.ts <live-theme.json> \
 *     [--settings <theme-settings.json>] [--apply]
 *
 * `<live-theme.json>`: `{ themeId, files, templates, settingValues }`, the files as Edit code reads
 * them and the templates as Customize reads them. Keep it out of the repo. Pictures and videos
 * point at this machine's Files when the same file is there, else they stay on the public CDN.
 */
import { createHash } from 'node:crypto'
import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { loadEnv } from '@commerce/config'
import {
  duplicateTheme,
  getTheme,
  LOCAL_UPLOAD_DIR,
  listThemes,
  localStoragePath,
  renameTheme,
  themeImportFor,
  updateThemeSettings,
} from '@commerce/core'
import {
  createDb,
  media,
  newId,
  type StoreTx,
  store,
  themeFile,
  themeImport,
  themeTemplate,
  withStore,
} from '@commerce/db'
import { and, eq } from 'drizzle-orm'
import { safeThemePath, themeContentType } from '../../packages/core/src/theme-import/archive'

const COPY_NAME = 'Live copy (Zero Drift)'
/** Where the local admin keeps uploaded files. */
const UPLOADS = join(import.meta.dirname, '../../apps/admin', LOCAL_UPLOAD_DIR)
const SOURCE_NAME = 'Glide (imported)'
const STORE_SLUG = 'waimers'
/** A live file's address: the store's folder, then `<media id>-<name>`. */
const LIVE_FILE = /https:\/\/cdn\.koomerce\.app\/stores\/[0-9a-f-]{36}\/media\/([\w.-]+)/g

type LiveTheme = {
  themeId: string
  files: { path: string; binary: boolean; body: string | null }[]
  templates: { template: string; suffix: string; data: unknown }[]
  settingValues: Record<string, unknown>
}

function assertLocal(url: string) {
  const host = new URL(url).hostname
  if (host !== 'localhost' && host !== '127.0.0.1') {
    throw new Error(`import-live: refusing a non-local database (${host})`)
  }
}

const readJson = (path: string) => JSON.parse(readFileSync(path, 'utf8'))

function readLiveTheme(path: string | undefined): LiveTheme {
  if (!path || path.startsWith('--')) throw new Error('import-live: pass the live theme JSON')
  const live = readJson(path) as LiveTheme
  if (!Array.isArray(live.files) || !Array.isArray(live.templates) || !live.settingValues) {
    throw new Error('import-live: the JSON needs files, templates and settingValues')
  }
  return live
}

/** `<media id>-<name>` without its id: the same picture has another id in each database. */
const fileName = (address: string) => (address.split('/').pop() ?? '').slice(37)

/**
 * Points live pictures and videos at this store's own copies; collects those it does not have. A
 * Files row can outlive its file on a developer's machine, so the file itself is checked.
 */
async function localizer(tx: StoreTx) {
  const rows = await tx.select({ url: media.url, key: media.key }).from(media)
  const onDisk = rows.filter((r) => r.key && existsSync(localStoragePath(r.key, UPLOADS)))
  const byName = new Map(onDisk.map((r) => [fileName(r.url), r.url]))
  const remote = new Set<string>()
  const localize = <T>(value: T): T =>
    JSON.parse(
      JSON.stringify(value).replace(LIVE_FILE, (address) => {
        const local = byName.get(fileName(address))
        if (!local) remote.add(fileName(address))
        return local ?? address
      }),
    )
  return { localize, remote }
}

/** Replaces the copy's text files, adds new ones, and drops those the live theme does not have. */
async function putFiles(tx: StoreTx, storeId: string, themeId: string, files: LiveTheme['files']) {
  const rows = await tx
    .select({ id: themeFile.id, path: themeFile.path, body: themeFile.body })
    .from(themeFile)
    .where(eq(themeFile.themeId, themeId))
  const have = new Map(rows.map((r) => [r.path, r]))
  const result = { added: 0, changed: 0, removed: 0, missingBinary: [] as string[] }
  for (const file of files) {
    const row = have.get(file.path)
    have.delete(file.path)
    if (file.binary || file.body === null) {
      if (!row) result.missingBinary.push(file.path)
      continue
    }
    if (row?.body === file.body) continue
    const path = safeThemePath(file.path)
    const type = path ? themeContentType(path) : null
    if (!path || !type?.text) throw new Error(`import-live: not a theme text file: ${file.path}`)
    const bytes = Buffer.from(file.body, 'utf8')
    const values = {
      body: file.body,
      draftBody: null,
      encoding: 'utf8' as const,
      contentType: type.type,
      size: bytes.byteLength,
      checksum: createHash('sha256').update(bytes).digest('hex').slice(0, 16),
    }
    if (row) {
      await tx.update(themeFile).set(values).where(eq(themeFile.id, row.id))
      result.changed++
    } else {
      await tx.insert(themeFile).values({ ...values, id: newId(), storeId, themeId, path })
      result.added++
    }
  }
  for (const row of have.values()) {
    await tx.delete(themeFile).where(eq(themeFile.id, row.id))
    result.removed++
  }
  return result
}

/** The copy's templates become exactly the live ones: the same pages, suffixes and sections. */
async function putTemplates(
  tx: StoreTx,
  storeId: string,
  themeId: string,
  templates: LiveTheme['templates'],
) {
  await tx.delete(themeTemplate).where(eq(themeTemplate.themeId, themeId))
  await tx.insert(themeTemplate).values(
    templates.map((t) => ({
      id: newId(),
      storeId,
      themeId,
      template: t.template,
      suffix: t.suffix,
      sections: t.data,
    })),
  )
}

async function importLive(tx: StoreTx, storeId: string, live: LiveTheme, settings: unknown) {
  const themes = await listThemes(tx)
  const source = themes.find((t) => t.name === SOURCE_NAME)
  if (!source) throw new Error(`import-live: no theme "${SOURCE_NAME}" to start from`)
  const existing = themes.find((t) => t.name === COPY_NAME)
  if (existing?.role === 'main') throw new Error('import-live: the copy is published; not touched')
  const copy = existing ?? (await duplicateTheme(tx, storeId, source.id))
  if (!existing) await renameTheme(tx, copy.id, COPY_NAME)

  const { localize, remote } = await localizer(tx)
  const files = await putFiles(tx, storeId, copy.id, live.files)
  await putTemplates(tx, storeId, copy.id, localize(live.templates))

  const record = await themeImportFor(tx, copy.id)
  if (!record) throw new Error('import-live: the copy has no import record')
  // The renderer caches a theme per import record version, so the new time is what shows it.
  await tx
    .update(themeImport)
    .set({
      settings: { ...record.settings, ...localize(live.settingValues) },
      updatedAt: new Date(),
    })
    .where(and(eq(themeImport.themeId, copy.id), eq(themeImport.storeId, storeId)))
  if (settings) await updateThemeSettings(tx, copy.id, localize(settings))
  if ((await getTheme(tx, copy.id))?.role !== 'unpublished') {
    throw new Error('import-live: the copy must stay unpublished')
  }
  return { id: copy.id, created: !existing, files, remote: [...remote].sort() }
}

class DryRun extends Error {}

async function main() {
  const env = loadEnv(process.env)
  const apply = process.argv.includes('--apply')
  assertLocal(env.DATABASE_URL)
  assertLocal(env.DATABASE_URL_OWNER)
  const live = readLiveTheme(process.argv[2])
  const at = process.argv.indexOf('--settings')
  const settingsPath = at > -1 ? process.argv[at + 1] : undefined
  const settings = settingsPath ? readJson(settingsPath).settings : null

  const owner = createDb(env.DATABASE_URL_OWNER)
  const [found] = await owner.select({ id: store.id }).from(store).where(eq(store.slug, STORE_SLUG))
  if (!found) throw new Error(`import-live: no store "${STORE_SLUG}"`)
  let result: Awaited<ReturnType<typeof importLive>> | undefined
  try {
    await withStore(createDb(env.DATABASE_URL), found.id, async (tx) => {
      result = await importLive(tx, found.id, live, settings)
      // A dry run does the whole import, then takes it back.
      if (!apply) throw new DryRun()
    })
  } catch (err) {
    if (!(err instanceof DryRun)) throw err
  }
  if (!result) throw new Error('import-live: nothing was imported')

  const { files, remote } = result
  const what = result.created ? 'new' : 'refreshed'
  console.log(
    `import-live: "${COPY_NAME}" ${apply ? result.id : '(dry run, pass --apply)'} ${what}`,
  )
  console.log(`  files: ${files.added} added, ${files.changed} changed, ${files.removed} removed`)
  console.log(`  templates: ${live.templates.length}`)
  console.log(`  binary files missing here: ${files.missingBinary.join(', ') || 'none'}`)
  console.log(`  pictures and videos read from the public CDN: ${remote.join(', ') || 'none'}`)
  process.exit(0)
}

main().catch((err) => {
  console.error(err)
  process.exit(1)
})
