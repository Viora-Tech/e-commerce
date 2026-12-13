#!/usr/bin/env bun
/**
 * Makes (or refreshes) the "Waimers native (draft)" theme on the LOCAL database: an unpublished
 * copy of Waimers' live theme (templates and imported files, so every Liquid section still
 * draws), with the Waimers Blocks tokens (`WAIMERS_BLOCKS_TOKENS`) and the Zero Drift and Blocks
 * section packs turned on for it. Native sections are swapped in there, section by section,
 * through Customize; the live theme is only read.
 *
 * Writes only the draft theme. Refuses any database that is not on localhost. Dry run unless
 * `--apply` is given.
 *
 *   bun run --env-file=.env scripts/waimers-native/seed-draft.ts [--apply]
 */
import { loadEnv } from '@commerce/config'
import {
  duplicateTheme,
  getTheme,
  listThemes,
  renameTheme,
  saveThemePacks,
  updateThemeSettings,
  WAIMERS_BLOCKS_TOKENS,
} from '@commerce/core'
import { createDb, store, withStore } from '@commerce/db'
import { eq } from 'drizzle-orm'

const DRAFT_NAME = 'Waimers native (draft)'
const STORE_SLUG = 'waimers'

function assertLocal(url: string) {
  const host = new URL(url).hostname
  if (host !== 'localhost' && host !== '127.0.0.1') {
    throw new Error(`seed-draft: refusing a non-local database (${host})`)
  }
}

async function main() {
  const env = loadEnv(process.env)
  const apply = process.argv.includes('--apply')
  assertLocal(env.DATABASE_URL)
  assertLocal(env.DATABASE_URL_OWNER)
  const owner = createDb(env.DATABASE_URL_OWNER)
  const app = createDb(env.DATABASE_URL)
  const [found] = await owner.select({ id: store.id }).from(store).where(eq(store.slug, STORE_SLUG))
  if (!found) throw new Error(`seed-draft: no store "${STORE_SLUG}"`)
  const storeId = found.id

  const result = await withStore(app, storeId, async (tx) => {
    const themes = await listThemes(tx)
    const live = themes.find((t) => t.role === 'main')
    if (!live) throw new Error('seed-draft: the store has no live theme')
    const existing = themes.find((t) => t.name === DRAFT_NAME && t.role !== 'main')
    if (!apply) return { live: live.id, draft: existing?.id ?? null, wrote: false }
    const draft = existing ?? (await duplicateTheme(tx, storeId, live.id))
    if (!existing) await renameTheme(tx, draft.id, DRAFT_NAME)
    const current = await getTheme(tx, draft.id)
    if (!current) throw new Error('seed-draft: the draft vanished')
    await updateThemeSettings(tx, draft.id, {
      ...current.settings,
      blocks: { ...WAIMERS_BLOCKS_TOKENS },
    })
    await saveThemePacks(tx, draft.id, ['zero-drift', 'blocks'])
    return { live: live.id, draft: draft.id, wrote: true }
  })

  console.log(`seed-draft: live theme ${result.live} (only read)`)
  if (!result.wrote) {
    console.log(`seed-draft: draft ${result.draft ?? '(would be created)'}; dry run, pass --apply`)
  } else {
    console.log(`seed-draft: "${DRAFT_NAME}" is ${result.draft}`)
  }
  process.exit(0)
}

main().catch((err) => {
  console.error(err)
  process.exit(1)
})
