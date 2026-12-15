#!/usr/bin/env bun
/**
 * Converts Waimers' home sections, one at a time, from Liquid to Blocks trees (a `KitSection`
 * holding groups and blocks) in the LOCAL "Waimers native (draft)" theme only. Each converted
 * section goes in right after its Liquid original, which is hidden (kept, so the live look stays
 * one click away and `shot-diff.ts` can compare); `--finish` deletes the hidden originals that
 * have a converted twin. Saved through the same draft-then-save path Customize uses.
 *
 *   bun run --env-file=.env scripts/waimers-native/convert-home.ts --only ships_today [--apply]
 *   bun run --env-file=.env scripts/waimers-native/convert-home.ts --finish [--apply]
 *
 * Refuses a database that is not on localhost and any theme but the draft. Dry run (prints the
 * tree) unless `--apply`.
 */
import { loadEnv } from '@commerce/config'
import {
  commitTemplateDraft,
  listThemes,
  loadTemplate,
  saveTemplateDraft,
  type TemplateData,
} from '@commerce/core'
import { createDb, store, themeFile, withStore } from '@commerce/db'
import { and, eq } from 'drizzle-orm'
import { CONVERTERS } from './convert'
import { type LiquidProps, makeCtx, type Node } from './convert/kit'

const DRAFT_NAME = 'Waimers native (draft)'
const STORE_SLUG = 'waimers'
/** Blocks I added by hand while testing the kit; never part of the converted page. */
const TEST_LEFTOVERS = new Set(['KitCountdown', 'KitTabs'])

function assertLocal(url: string) {
  const host = new URL(url).hostname
  if (host !== 'localhost' && host !== '127.0.0.1') {
    throw new Error(`convert-home: refusing a non-local database (${host})`)
  }
}

const arg = (name: string) => {
  const i = process.argv.indexOf(`--${name}`)
  return i >= 0 ? process.argv[i + 1] : undefined
}

/** Values the editor looks up while a page is open (a Product count's number, a grid's products). */
const LOOKED_UP = new Set(['total', 'resolved', 'hasCard', 'labels'])

/** A page as text without the looked-up values and the key order, to see a real edit. */
const plain = (data: unknown): string =>
  JSON.stringify(data, (key, value) => {
    if (LOOKED_UP.has(key)) return undefined
    if (!value || typeof value !== 'object' || Array.isArray(value)) return value
    return Object.fromEntries(Object.entries(value).sort(([a], [b]) => (a < b ? -1 : 1)))
  })

const twinId = (key: string) => `KitSection-wm-${key}`

async function main() {
  const env = loadEnv(process.env)
  const apply = process.argv.includes('--apply')
  const finish = process.argv.includes('--finish')
  const only = (arg('only') ?? '').split(',').filter(Boolean)
  if (!finish && only.length === 0)
    throw new Error('convert-home: give --only <sectionKey> or --finish')
  assertLocal(env.DATABASE_URL)
  assertLocal(env.DATABASE_URL_OWNER)
  const owner = createDb(env.DATABASE_URL_OWNER)
  const app = createDb(env.DATABASE_URL)
  const [found] = await owner.select({ id: store.id }).from(store).where(eq(store.slug, STORE_SLUG))
  if (!found) throw new Error(`convert-home: no store "${STORE_SLUG}"`)
  const storeId = found.id

  await withStore(app, storeId, async (tx) => {
    const draft = (await listThemes(tx)).find((t) => t.name === DRAFT_NAME && t.role !== 'main')
    if (!draft) throw new Error('convert-home: run seed-draft.ts --apply first')
    const read = async (path: string) => {
      const [row] = await tx
        .select({ body: themeFile.body })
        .from(themeFile)
        .where(and(eq(themeFile.themeId, draft.id), eq(themeFile.path, path)))
      // Shopify JSON files may open with a /* … */ banner.
      return row?.body
        ? (JSON.parse(row.body.replace(/^\s*\/\*[\s\S]*?\*\//, '')) as Record<string, unknown>)
        : {}
    }
    const locale = await read('locales/en.default.json')
    const settings = await read('config/settings_data.json')
    const current = (
      typeof settings.current === 'string'
        ? (settings.presets as Record<string, unknown>)?.[settings.current]
        : settings.current
    ) as { color_schemes?: Record<string, { settings: Record<string, string> }> } | undefined
    const schemes = Object.fromEntries(
      Object.entries(current?.color_schemes ?? {}).map(([id, s]) => [id, s.settings]),
    )
    const loaded = await loadTemplate(tx, draft.id, 'home', '', {})
    const edited = await loadTemplate(tx, draft.id, 'home', '', { withDraft: true })
    // Opening Customize alone saves a draft with the live numbers it looked up; nothing is lost.
    if (edited.draft && plain(edited.data) !== plain(loaded.data))
      throw new Error(
        'convert-home: the home page has unsaved Customize edits; save or discard them first',
      )
    if (edited.draft) console.log('replacing a Customize draft that only holds looked-up numbers')
    let content = loaded.data.content.filter((s) => !TEST_LEFTOVERS.has(s.type)) as Node[]

    if (finish) {
      const twins = new Set(content.map((s) => s.props.id))
      content = content.filter(
        (s) => !(s.type === 'LiquidSection' && twins.has(twinId(String(s.props.sectionKey)))),
      )
    }
    for (const key of only) {
      const i = content.findIndex((s) => s.type === 'LiquidSection' && s.props.sectionKey === key)
      if (i < 0) throw new Error(`convert-home: no Liquid section "${key}" on home`)
      const original = content[i] as Node
      const type = String(original.props.sectionType)
      const convert = CONVERTERS[type]
      if (!convert) throw new Error(`convert-home: no converter for "${type}" yet`)
      const tree = convert(original.props as LiquidProps, makeCtx(key, { locale, schemes }))
      tree.props.id = twinId(key)
      tree.props._name = original.props._name
      content = content.filter((s) => s.props.id !== twinId(key))
      const at = content.findIndex((s) => s.props.id === original.props.id)
      content[at] = { ...original, props: { ...original.props, _hidden: true } }
      content.splice(at + 1, 0, tree)
      if (!apply) console.log(JSON.stringify(tree, null, 1))
    }
    const data = { ...loaded.data, content } as TemplateData
    if (!apply) {
      console.log(`dry run: ${content.length} sections; add --apply to save`)
      return
    }
    await saveTemplateDraft(tx, storeId, { themeId: draft.id, template: 'home', suffix: '', data })
    const saved = await commitTemplateDraft(tx, { themeId: draft.id, template: 'home', suffix: '' })
    console.log(saved ? `saved home: ${content.length} sections` : 'nothing changed')
  })
  process.exit(0)
}

main().catch((err) => {
  console.error(err instanceof Error ? err.message : err)
  process.exit(1)
})
