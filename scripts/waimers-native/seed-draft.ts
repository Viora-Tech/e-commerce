#!/usr/bin/env bun
/**
 * Makes "Waimers native v2" on the LOCAL database: an unpublished copy of the theme live on
 * www.waimers.in (its files, templates and settings, from "Live copy (Zero Drift)"), so every
 * page draws as live does until its sections are converted, with the Waimers look on top
 * (`waimersLook`: tokens, schemes, dark by default) and the Zero Drift and Blocks section packs
 * turned on. `convert-home.ts` then swaps in native sections.
 *
 * Running it again only puts the look and packs back; pages already converted stay. The live
 * copy is only read. Refuses any database that is not on localhost. Dry run unless `--apply`.
 *
 *   bun run --env-file=.env scripts/waimers-native/seed-draft.ts [--apply]
 */
import {
  duplicateTheme,
  getTheme,
  renameTheme,
  saveThemePacks,
  updateThemeSettings,
  waimersLook,
} from '@commerce/core'
import { inWaimers, NATIVE_NAME, waimersThemes } from './theme'

async function main() {
  const apply = process.argv.includes('--apply')
  await inWaimers(async (tx, storeId) => {
    const { copy, native } = await waimersThemes(tx)
    if (!apply) {
      console.log(`seed-draft: "${NATIVE_NAME}" ${native?.id ?? 'would be created'}; pass --apply`)
      return
    }
    const made = native ?? (await duplicateTheme(tx, storeId, copy.id))
    if (!native) await renameTheme(tx, made.id, NATIVE_NAME)
    const current = await getTheme(tx, made.id)
    if (!current) throw new Error('seed-draft: the theme vanished')
    await updateThemeSettings(tx, made.id, waimersLook(current.settings))
    await saveThemePacks(tx, made.id, ['zero-drift', 'blocks'])
    console.log(`seed-draft: "${NATIVE_NAME}" ${native ? 'refreshed' : 'created'}: ${made.id}`)
  })
  process.exit(0)
}

main().catch((err) => {
  console.error(err)
  process.exit(1)
})
