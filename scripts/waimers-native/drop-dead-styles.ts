#!/usr/bin/env bun
/**
 * Takes out of "Waimers native v2" the home page styles that only dressed the imported (Liquid)
 * home sections, now that every home section is drawn by blocks. Not one of their rules matches
 * anything on the native home page (each names a class of a Liquid section: `hero-carousel`,
 * `.category-panel`, `.tabbed-products__…`), yet they were sent inline with every visit,
 * about 3.5 KB zipped of the home page's HTML.
 *
 * - `layout/theme.liquid`: no longer renders `revamp-home` on the home template.
 * - `snippets/revamp-scripts.liquid`: its home-only `<style>` (hero height and the Diwali video
 *   slide, both on `hero-carousel`) goes; the script after it stays, the native review
 *   slideshow and the in-page links use it.
 *
 * The files are saved and published as Edit code does, so the old text stays in each file's
 * versions. Stops if the theme already has unpublished code saves (they would go live with these).
 * The live copy is never touched. Dry run unless `--apply`.
 *
 *   bun run --env-file=.env scripts/waimers-native/drop-dead-styles.ts [--apply]
 */
import { publishCodeDrafts, readCodeFile, saveCodeFile } from '@commerce/core'
import { themeFile } from '@commerce/db'
import { and, eq, sql } from 'drizzle-orm'
import { inWaimers, NATIVE_NAME, waimersThemes } from './theme'

type Cut = { path: string; drop: (body: string) => string }

const HOME_RENDER =
  /[ \t]*\{%-? if template\.name == 'index' -?%\}\{% render 'revamp-home' %\}\{%-? endif -?%\}\r?\n/

const HOME_STYLE =
  /\{%- if template\.name == 'index' -%\}\s*<style>[\s\S]*?<\/style>\s*\{%- endif -%\}\r?\n/

const CUTS: Cut[] = [
  { path: 'layout/theme.liquid', drop: (body) => body.replace(HOME_RENDER, '') },
  { path: 'snippets/revamp-scripts.liquid', drop: (body) => body.replace(HOME_STYLE, '') },
]

async function main() {
  const apply = process.argv.includes('--apply')
  await inWaimers(async (tx, storeId) => {
    const { native } = await waimersThemes(tx)
    if (!native) throw new Error('drop-dead-styles: run seed-draft.ts --apply first')
    const [pending] = await tx
      .select({ path: themeFile.path })
      .from(themeFile)
      .where(and(eq(themeFile.themeId, native.id), sql`${themeFile.draftBody} is not null`))
      .limit(1)
    if (pending) throw new Error(`drop-dead-styles: unpublished save in ${pending.path}; stop`)
    let changed = 0
    for (const cut of CUTS) {
      const { body } = await readCodeFile(tx, native.id, cut.path)
      const next = cut.drop(body)
      const saved = body.length - next.length
      console.log(`${cut.path}: ${saved ? `${saved} characters out` : 'already clean'}`)
      if (!saved || !apply) continue
      await saveCodeFile(tx, storeId, { themeId: native.id, path: cut.path, body: next })
      changed++
    }
    if (!apply) {
      console.log(`drop-dead-styles: dry run on "${NATIVE_NAME}"; pass --apply`)
      return
    }
    if (changed) await publishCodeDrafts(tx, storeId, { themeId: native.id })
    console.log(`drop-dead-styles: ${changed} file(s) published on "${NATIVE_NAME}"`)
  })
  process.exit(0)
}

main().catch((err) => {
  console.error(err)
  process.exit(1)
})
