#!/usr/bin/env bun
import { loadEnv } from '@commerce/config'
/**
 * Runs the 30 store search test questions (`STORE_SEARCH_QUESTIONS`, @commerce/core) against
 * one store's own words and prints the top hits for each, with a pass when a hit of an
 * expected kind came back. No AI call and no writes: it reads like Ask AI's `storeSearch` tool.
 * Use it to judge whether word search is enough before adding search by meaning.
 *
 *   bun scripts/store-search-questions.ts                 # the store with slug "waimers"
 *   bun scripts/store-search-questions.ts --store <slug>
 *   bun scripts/store-search-questions.ts --json          # machine-readable
 */
import { STORE_SEARCH_QUESTIONS, searchStore } from '@commerce/core'
import { createDb, store, withStore } from '@commerce/db'
import { eq } from 'drizzle-orm'

async function main() {
  const env = loadEnv(process.env)
  const at = process.argv.indexOf('--store')
  const slug = at > -1 ? (process.argv[at + 1] ?? 'waimers') : 'waimers'
  const json = process.argv.includes('--json')
  const owner = createDb(env.DATABASE_URL_OWNER)
  const app = createDb(env.DATABASE_URL)
  const [s] = await owner.select({ id: store.id }).from(store).where(eq(store.slug, slug))
  if (!s) throw new Error(`No store with slug "${slug}"`)

  const results = []
  for (const q of STORE_SEARCH_QUESTIONS) {
    const hits = await withStore(app, s.id, (tx) =>
      searchStore({ storeId: s.id, tx }, q.question, { limit: 5 }),
    )
    const pass = hits.some((h) => q.expect.includes(h.kind))
    results.push({ ...q, pass, hits })
    if (json) continue
    console.log(`\n${pass ? 'PASS' : 'MISS'}  [${q.topic}] ${q.question}`)
    for (const h of hits) {
      console.log(`   ${h.score.toFixed(2)} ${h.kind.padEnd(9)} ${h.title}  (${h.adminPath})`)
      console.log(`        ${h.text.slice(0, 140).replace(/\n/g, ' ')}`)
    }
    if (hits.length === 0) console.log('   (no hits)')
  }
  const passed = results.filter((r) => r.pass).length
  if (json) console.log(JSON.stringify(results, null, 2))
  else
    console.log(
      `\nstore-search-questions: ${passed}/${results.length} found a source of the expected kind.`,
    )
  await owner.$client.end()
  await app.$client.end()
}

main().catch((err) => {
  console.error(err)
  process.exit(1)
})
