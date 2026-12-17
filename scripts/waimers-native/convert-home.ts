#!/usr/bin/env bun
/**
 * Converts sections of any page of "Waimers native v2" (LOCAL database only) from Liquid to
 * Blocks trees (a `KitSection` holding groups and blocks). A converted section goes in right
 * after its Liquid original, which is hidden; `--finish` deletes the hidden originals that have a
 * converted twin. A section can be converted again at any time: without its original on the page,
 * its settings are read from the live copy. Saved through the same draft-then-save path
 * Customize uses.
 *
 *   bun run --env-file=.env scripts/waimers-native/convert-home.ts --only ships_today [--apply]
 *   … --template page --suffix about --only discord      one section of another page
 *   … --template footer --all                            every section there with a converter
 *   … --every                                            the same on every page of the theme
 *   … --finish                                           drop the originals (with any of these)
 *
 * Dry run unless `--apply`: names what it would do, and with `--only` prints the tree.
 */
import {
  commitTemplateDraft,
  listTemplates,
  loadTemplate,
  saveTemplateDraft,
  type TemplateData,
  type TemplateKey,
} from '@commerce/core'
import type { StoreTx } from '@commerce/db'
import { CONVERTERS } from './convert'
import { blockDefaults, type LiquidProps, makeCtx, type Node, type ThemeFiles } from './convert/kit'
import { pageEdits } from './page-edits'
import { arg, inWaimers, waimersThemes } from './theme'
import { readThemeFiles } from './theme-files'

const apply = process.argv.includes('--apply')
const finish = process.argv.includes('--finish')

type Page = { template: TemplateKey; suffix: string }
type Work = { tx: StoreTx; storeId: string; themeId: string; copyId: string; files: ThemeFiles }

/** Pages a theme has from the code until they are first saved, so the theme does not list them. */
const UNSAVED: Page[] = [
  { template: 'search', suffix: '' },
  { template: 'cart', suffix: '' },
]

const pageName = ({ template, suffix }: Page) => (suffix ? `${template}.${suffix}` : template)
const twinId = (key: string) => `KitSection-wm-${key}`
/** A page's main section is our own older one with the theme's settings; it has no key of its own. */
const MAIN: Record<string, string> = {
  MainProduct: 'main-product',
  MainCollection: 'main-collection',
  MainSearch: 'main-search',
  MainCart: 'main-cart',
  MainBlog: 'main-blog',
  MainArticle: 'main-article',
}
const isMain = (s: Node) => Object.hasOwn(MAIN, s.type)
const keyOf = (s: Node) => (isMain(s) ? 'main' : String(s.props.sectionKey))
const kindOf = (s: Node) => MAIN[s.type] ?? String(s.props.sectionType)
const isLiquid = (s: Node, key?: string) =>
  (s.type === 'LiquidSection' || isMain(s)) && (key === undefined || keyOf(s) === key)

/** The page's saved sections; stops on a Customize draft that holds a person's own edits. */
async function savedPage({ tx, themeId }: Work, page: Page): Promise<TemplateData> {
  const loaded = await loadTemplate(tx, themeId, page.template, page.suffix, {})
  const edited = await loadTemplate(tx, themeId, page.template, page.suffix, { withDraft: true })
  // Opening Customize can save a draft of looked-up numbers and filled-in defaults; nobody's edit.
  const edits = edited.draft ? pageEdits(loaded.data, edited.data, blockDefaults) : []
  if (edits.length > 0)
    throw new Error(
      `convert-home: ${pageName(page)} has unsaved Customize edits; save or discard them first\n${edits.join('\n')}`,
    )
  return loaded.data
}

/** The Liquid section `key`: the one on the page, else the live copy's. */
async function original(work: Work, page: Page, content: Node[], key: string): Promise<Node> {
  const here = content.find((s) => isLiquid(s, key))
  if (here) return here
  const copy = await loadTemplate(work.tx, work.copyId, page.template, page.suffix, {})
  const there = (copy.data.content as Node[]).find((s) => isLiquid(s, key))
  if (!there) throw new Error(`convert-home: no Liquid section "${key}" on ${pageName(page)}`)
  return there
}

/** Every section of the page that has a converter and is shown on live. */
async function convertible(work: Work, page: Page): Promise<string[]> {
  const copy = await loadTemplate(work.tx, work.copyId, page.template, page.suffix, {})
  return (copy.data.content as Node[])
    .filter((s) => isLiquid(s) && !s.props._hidden && CONVERTERS[kindOf(s)])
    .map(keyOf)
}

async function convertPage(work: Work, page: Page, keys: string[], print: boolean) {
  const saved = await savedPage(work, page)
  let content = saved.content as Node[]
  for (const key of keys) {
    const from = await original(work, page, content, key)
    const convert = CONVERTERS[kindOf(from)]
    if (!convert) throw new Error(`convert-home: no converter for "${kindOf(from)}" yet`)
    const tree = convert(from.props as LiquidProps, makeCtx(key, work.files))
    tree.props.id = twinId(key)
    tree.props._name = from.props._name
    // The search and cart pages started from the Blocks theme's own section, not the live one.
    const starter = (s: Node) => isMain(from) && s.type === tree.type
    const twin = content.findIndex((s) => s.props.id === twinId(key) || starter(s))
    if (twin >= 0) content = content.with(twin, tree)
    else {
      const at = content.findIndex((s) => isLiquid(s, key))
      if (at < 0) throw new Error(`convert-home: "${key}" was taken off ${pageName(page)}`)
      const hidden = { ...from, props: { ...from.props, _hidden: true } }
      content = [...content.slice(0, at), hidden, tree, ...content.slice(at + 1)]
    }
    if (print) console.log(JSON.stringify(tree, null, 1))
  }
  if (finish) {
    const ids = new Set(content.map((s) => s.props.id))
    content = content.filter((s) => !(isLiquid(s) && ids.has(twinId(keyOf(s)))))
  }
  const what = `${pageName(page)}: ${keys.join(', ') || 'nothing to convert'}`
  if (!apply) {
    console.log(`dry run, ${what}`)
    return
  }
  const target = { themeId: work.themeId, ...page }
  const data = { ...saved, content } as TemplateData
  await saveTemplateDraft(work.tx, work.storeId, { ...target, data })
  const changed = await commitTemplateDraft(work.tx, target)
  console.log(`${changed ? 'saved' : 'unchanged'}, ${what}`)
}

async function main() {
  const every = process.argv.includes('--every')
  const all = process.argv.includes('--all')
  const only = (arg('only') ?? '').split(',').filter(Boolean)
  if (!every && !all && !finish && only.length === 0)
    throw new Error('convert-home: give --only <sectionKey>, --all, --every or --finish')

  await inWaimers(async (tx, storeId) => {
    const { copy, native } = await waimersThemes(tx)
    if (!native) throw new Error('convert-home: run seed-draft.ts --apply first')
    const files = await readThemeFiles(tx, native.id)
    const work = { tx, storeId, themeId: native.id, copyId: copy.id, files }
    const pages = await listTemplates(tx, native.id)
    if (every) {
      for (const { template, suffix } of pages) {
        const keys = await convertible(work, { template, suffix })
        if (keys.length) await convertPage(work, { template, suffix }, keys, false)
      }
      return
    }
    const want = { template: arg('template') ?? 'home', suffix: arg('suffix') ?? '' }
    const page =
      pages.find((p) => p.template === want.template && p.suffix === want.suffix) ??
      UNSAVED.find((p) => p.template === want.template && p.suffix === want.suffix)
    if (!page) throw new Error(`convert-home: no page "${want.template}" "${want.suffix}"`)
    const at = { template: page.template, suffix: page.suffix }
    const keys = all ? await convertible(work, at) : only
    await convertPage(work, at, keys, !apply && only.length > 0)
  })
  process.exit(0)
}

main().catch((err) => {
  console.error(err instanceof Error ? err.message : err)
  process.exit(1)
})
