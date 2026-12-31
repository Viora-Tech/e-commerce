/**
 * What a storefront page can be made of, each piece ("unit") with the source it starts from:
 *
 * - `shell`: everything the store layout draws around a page.
 * - `type:<Section>`: one section or block type of the theme config, its storefront renderer too.
 * - `app:<id>`: one app's storefront blocks and embeds; `app:*` all of them.
 * - `template:<key>`: what a theme template's route draws beside its sections.
 * - `page:<name>`: a page with no template (checkout, order tracking...).
 *
 * Read from the source only, so what appears after a click is counted like what is there at once.
 */
import { globSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import ts from 'typescript'
import { ROOT } from './compile-css.mjs'
import { allExports, exportOf, moduleOf, walkFrom } from './module-graph.mjs'

const slashes = (path) => path.replaceAll('\\', '/')
const APP_SRC = join(ROOT, 'apps/storefront/src')
const STORE = join(APP_SRC, 'app/-s/[storeId]')

const isTest = (path) => /\.test\.|\.test-util\.|\.generated\./.test(path)
const filesIn = (dir, patterns) =>
  globSync(patterns, { cwd: dir })
    .filter((path) => !isTest(path))
    .sort()
    .map((path) => join(dir, path))

/** The section config lives here: an object key that starts with a capital names a type. */
const CONFIG_FILES = ['sections/**/*.{ts,tsx}', 'puck-config.tsx', 'blog-posts-block.tsx']
const isConfig = (path) =>
  /\/packages\/blocks\/src\/(sections\/|puck-config\.tsx$|blog-posts-block\.tsx$)/.test(
    slashes(path),
  )
/** `Hero`, and `reviews/Carousel` for an app's own sections that live beside ours. */
const TYPE_NAME = /^(?:[a-z0-9-]+\/)?[A-Z][A-Za-z0-9]+$/

/** Every app's blocks: never followed from a page, they are units of their own. */
const APP_REGISTRY = /\/packages\/core\/src\/plugins\/registries\.ts$/

/** Theme templates and the routes that draw them, under `app/-s/[storeId]/`. */
const TEMPLATES = {
  home: ['page.tsx'],
  product: ['products/[[]handle]/page.tsx'],
  collection: ['collections/[[]handle]/page.tsx'],
  search: ['search/page.tsx'],
  cart: ['cart/page.tsx'],
  page: ['pages/[[]handle]/page.tsx'],
  blog: ['blogs/[[]blog]/page.tsx'],
  article: ['blogs/[[]blog]/[[]article]/page.tsx'],
  not_found: ['not-found.tsx'],
  login: ['account/login/page.tsx'],
  // The signed-in layout draws the template once around all of these.
  account: ['account/(signed-in)/**/{layout,page}.tsx'],
}

/** Pages without a template, by the name `PageStyles` is given. */
const PAGES = {
  account: ['account/layout.tsx', 'account/{register,deleted,login/link}/page.tsx'],
  checkout: ['checkout/**/{layout,page,error}.tsx'],
  'checkout-preview': ['checkout-preview/page.tsx'],
  collections: ['collections/page.tsx'],
  help: ['help/page.tsx'],
  policies: ['policies/**/page.tsx'],
  // The pages `SystemPanel` draws.
  system: ['{cod,newsletter/confirm,unsubscribe}/**/page.tsx', 'reviews/unsubscribe/page.tsx'],
  rewards: ['pages/rewards/page.tsx'],
  returns: ['returns/page.tsx'],
  'track-order': ['track-order/page.tsx'],
  wishlist: ['wishlist/page.tsx', 'pages/wishlist/page.tsx'],
}

/** Documents of their own, outside the store layout. */
const DOCUMENTS = { cart: '-d', chat: '-c', contract: '-k', form: '-o', password: '-p' }

const propertyType = (node) =>
  ts.isPropertyAssignment(node) &&
  (ts.isIdentifier(node.name) || ts.isStringLiteral(node.name)) &&
  TYPE_NAME.test(node.name.text)
    ? node.name.text
    : null

/** A route's `renderers: { Header: … }`: what it draws for a type, only where that type stands. */
const isRenderer = (node) => {
  const list = node.parent?.parent
  return list && ts.isPropertyAssignment(list) && list.name.getText() === 'renderers'
}

const cut = (node, mod) =>
  propertyType(node) !== null && (isConfig(mod.path) || Boolean(isRenderer(node)))

/** Every place that says how a type is drawn: its config, its routes' renderers. */
function typeEntries() {
  const entries = new Map()
  const collect = (path) => {
    const mod = moduleOf(path)
    const visit = (node) => {
      if (ts.isTypeNode(node)) return
      if (cut(node, mod)) {
        const type = propertyType(node)
        entries.set(type, [...(entries.get(type) ?? []), { mod, node }])
      }
      ts.forEachChild(node, visit)
    }
    ts.forEachChild(mod.source, visit)
  }
  for (const path of filesIn(join(ROOT, 'packages/blocks/src'), CONFIG_FILES)) collect(path)
  for (const path of filesIn(APP_SRC, ['**/*.tsx'])) collect(path)
  return entries
}

/** The text of a string, a constant holding one, or a template whose first part is one. */
function leadingText(path, node) {
  if (ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node)) return node.text
  if (ts.isTemplateExpression(node)) {
    const first = node.templateSpans[0]
    const value = node.head.text || leadingText(path, first.expression)
    return value === null ? null : value + (node.head.text ? '' : first.literal.text)
  }
  if (ts.isAsExpression(node)) return leadingText(path, node.expression)
  if (!ts.isIdentifier(node)) return null
  const mod = moduleOf(path)
  const imported = mod.imports.get(node.text)
  const at = imported ? exportOf(imported.from, imported.name) : { path, name: node.text }
  const decl = at && moduleOf(at.path).decls.get(at.name)
  return decl && ts.isVariableDeclaration(decl) && decl.initializer
    ? leadingText(at.path, decl.initializer)
    : null
}

/** The app ids a blocks file defines blocks for (`type: 'emi/Offers'`), read from its source. */
function appIds(path) {
  const ids = new Set()
  const visit = (node) => {
    if (ts.isPropertyAssignment(node) && node.name.getText() === 'type') {
      const id = /^([a-z0-9-]+)\/[A-Z]/.exec(leadingText(path, node.initializer) ?? '')?.[1]
      if (id) ids.add(id)
    }
    ts.forEachChild(node, visit)
  }
  ts.forEachChild(moduleOf(path).source, visit)
  return ids
}

/** The apps' own block files: each names the SDK's definition types. */
function appFiles() {
  return filesIn(join(ROOT, 'packages'), ['*/src/**/*.tsx']).filter(
    (path) =>
      !/\/packages\/(blocks|plugins)\//.test(slashes(path)) &&
      /\bApp(Block|Embed)Definition\b/.test(readFileSync(path, 'utf8')),
  )
}

const defaults = (paths) =>
  paths.map((path) => ({ path, name: exportOf(path, 'default')?.name ?? '*' }))

/** Every unit with the strings its code holds and the files it comes from. */
export function readUnits() {
  const entries = typeEntries()
  const options = {
    cut,
    stop: (path) => APP_REGISTRY.test(slashes(path)),
    typeRef: (node) =>
      ts.isPropertyAccessExpression(node) &&
      entries.has(node.name.text) &&
      isConfig(node.getSourceFile().fileName)
        ? node.name.text
        : null,
  }
  const units = new Map()
  const add = (name, starts) => {
    if (starts.length === 0) throw new Error(`page styles: no source found for "${name}"`)
    units.set(name, walkFrom(starts, options))
  }

  for (const [type, starts] of entries) add(`type:${type}`, starts)
  const apps = appFiles()
  add(
    'app:*',
    apps.flatMap((path) => allExports(path)),
  )
  const byId = new Map()
  for (const path of apps)
    for (const id of appIds(path)) byId.set(id, [...(byId.get(id) ?? []), ...allExports(path)])
  for (const [id, starts] of byId) add(`app:${id}`, starts)

  add('shell', defaults([join(STORE, 'layout.tsx')]))
  for (const [key, globs] of Object.entries(TEMPLATES))
    add(`template:${key}`, defaults(filesIn(STORE, globs)))
  for (const [key, globs] of Object.entries(PAGES))
    add(`page:${key}`, defaults(filesIn(STORE, globs)))
  for (const [key, dir] of Object.entries(DOCUMENTS))
    add(
      `page:${key}`,
      defaults(filesIn(join(APP_SRC, 'app', dir), ['**/{layout,page,not-found,error}.tsx'])),
    )

  withReferences(units)
  return units
}

/** A block drawn through another one's config (`theme.BlocksGroup.render`) brings its strings. */
function withReferences(units) {
  for (const unit of units.values()) {
    const open = [...unit.refs]
    const seen = new Set()
    while (open.length) {
      const type = open.pop()
      if (seen.has(type)) continue
      seen.add(type)
      const other = units.get(`type:${type}`)
      if (!other) continue
      for (const token of other.tokens) unit.tokens.add(token)
      open.push(...other.refs)
    }
  }
}

/** Source files whose text may name a class: the code a shopper's page is made by. */
export const sourceFiles = () => [
  ...filesIn(APP_SRC, ['**/*.{ts,tsx}']),
  ...filesIn(join(ROOT, 'packages'), [
    '{blocks,core,plugin-*,plugins,richtext,ui}/src/**/*.{ts,tsx}',
  ]),
]
