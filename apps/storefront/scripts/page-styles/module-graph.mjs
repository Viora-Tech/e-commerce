/**
 * The storefront's source as a graph of top-level declarations: what each one refers to, followed
 * through imports and barrels, and the strings it holds. Finer than files on purpose: a registry
 * file imports every section, but one section's entry refers only to its own component.
 */
import { existsSync, readFileSync, statSync } from 'node:fs'
import { dirname, join } from 'node:path'
import ts from 'typescript'
import { addTokens } from './class-tokens.mjs'
import { ROOT } from './compile-css.mjs'

const APP_SRC = join(ROOT, 'apps/storefront/src')
const ENDINGS = ['', '.ts', '.tsx', '.mts', '.js', '.mjs', '/index.ts', '/index.tsx']

const isFile = (path) => existsSync(path) && statSync(path).isFile()
const withEnding = (path) => ENDINGS.map((end) => path + end).find(isFile) ?? null

const packages = new Map()
/** A workspace package's `exports`, or null for one from npm. */
function packageExports(name) {
  if (!packages.has(name)) {
    const file = join(ROOT, 'packages', name.slice('@commerce/'.length), 'package.json')
    packages.set(
      name,
      isFile(file) ? { dir: dirname(file), ...JSON.parse(readFileSync(file, 'utf8')) } : null,
    )
  }
  return packages.get(name)
}

/** The source file an import names; null for an npm package or a file without code (CSS). */
export function resolveImport(from, specifier) {
  if (/\.(css|json|svg|png)$/.test(specifier)) return null
  if (specifier.startsWith('@/')) return withEnding(join(APP_SRC, specifier.slice(2)))
  if (specifier.startsWith('.')) return withEnding(join(dirname(from), specifier))
  if (!specifier.startsWith('@commerce/')) return null
  const [scope, short, ...rest] = specifier.split('/')
  const pkg = packageExports(`${scope}/${short}`)
  // A package left out of a pruned checkout would silently cost its classes.
  if (!pkg) throw new Error(`page styles: ${specifier} (from ${from}) is not in this checkout`)
  const wanted = rest.length ? `./${rest.join('/')}` : '.'
  for (const [key, target] of Object.entries(pkg.exports ?? {})) {
    const path = typeof target === 'string' ? target : (target.default ?? target.import)
    if (key === wanted) return withEnding(join(pkg.dir, path))
    const [head, tail] = key.split('*')
    if (tail !== undefined && wanted.startsWith(head) && wanted.endsWith(tail))
      return withEnding(
        join(pkg.dir, path.replace('*', wanted.slice(head.length, wanted.length - tail.length))),
      )
  }
  return null
}

const modules = new Map()

/** One file read: its top-level declarations, imports and exports. */
export function moduleOf(path) {
  const known = modules.get(path)
  if (known) return known
  const kind = /\.(tsx|js|mjs)$/.test(path) ? ts.ScriptKind.TSX : ts.ScriptKind.TS
  const source = ts.createSourceFile(
    path,
    readFileSync(path, 'utf8'),
    ts.ScriptTarget.Latest,
    true,
    kind,
  )
  const mod = {
    path,
    source,
    /** name → the declaration's node */
    decls: new Map(),
    /** local name → { from, name } (`*` for a namespace) */
    imports: new Map(),
    /** exported name → { local } or { from, name } */
    exports: new Map(),
    /** files of `export * from` */
    stars: [],
    /** statements that run when the file loads */
    effects: [],
  }
  modules.set(path, mod)
  for (const statement of source.statements) readStatement(mod, statement)
  return mod
}

const isExported = (node) =>
  ts.canHaveModifiers(node) &&
  (ts.getModifiers(node) ?? []).some((m) => m.kind === ts.SyntaxKind.ExportKeyword)
const isDefault = (node) =>
  ts.canHaveModifiers(node) &&
  (ts.getModifiers(node) ?? []).some((m) => m.kind === ts.SyntaxKind.DefaultKeyword)

function bindingNames(name) {
  if (ts.isIdentifier(name)) return [name.text]
  return name.elements.flatMap((e) => (ts.isOmittedExpression(e) ? [] : bindingNames(e.name)))
}

function readStatement(mod, s) {
  if (ts.isImportDeclaration(s)) {
    const clause = s.importClause
    const from = resolveImport(mod.path, s.moduleSpecifier.text)
    if (!clause || clause.isTypeOnly || !from) return
    if (clause.name) mod.imports.set(clause.name.text, { from, name: 'default' })
    const named = clause.namedBindings
    if (named && ts.isNamespaceImport(named)) mod.imports.set(named.name.text, { from, name: '*' })
    else if (named)
      for (const e of named.elements)
        if (!e.isTypeOnly)
          mod.imports.set(e.name.text, { from, name: (e.propertyName ?? e.name).text })
  } else if (ts.isExportDeclaration(s)) {
    if (s.isTypeOnly) return
    const from = s.moduleSpecifier ? resolveImport(mod.path, s.moduleSpecifier.text) : null
    if (s.moduleSpecifier && !from) return
    if (!s.exportClause) mod.stars.push(from)
    else if (ts.isNamespaceExport(s.exportClause))
      mod.exports.set(s.exportClause.name.text, { from, name: '*' })
    else
      for (const e of s.exportClause.elements) {
        if (e.isTypeOnly) continue
        const name = (e.propertyName ?? e.name).text
        mod.exports.set(e.name.text, from ? { from, name } : { local: name })
      }
  } else if (ts.isExportAssignment(s)) {
    mod.decls.set('default', s.expression)
    mod.exports.set('default', { local: 'default' })
  } else if (ts.isVariableStatement(s)) {
    for (const d of s.declarationList.declarations)
      for (const name of bindingNames(d.name)) {
        mod.decls.set(name, d)
        if (isExported(s)) mod.exports.set(name, { local: name })
      }
  } else if (ts.isFunctionDeclaration(s) || ts.isClassDeclaration(s) || ts.isEnumDeclaration(s)) {
    const name = s.name?.text ?? 'default'
    mod.decls.set(name, s)
    if (isExported(s)) mod.exports.set(isDefault(s) ? 'default' : name, { local: name })
  } else if (
    !ts.isInterfaceDeclaration(s) &&
    !ts.isTypeAliasDeclaration(s) &&
    !ts.isModuleDeclaration(s)
  ) {
    mod.effects.push(s)
  }
}

/** The declaration behind an exported name, through barrels: `{ path, name }`, or null. */
export function exportOf(path, name, seen = new Set()) {
  if (seen.has(path)) return null
  seen.add(path)
  const mod = moduleOf(path)
  const own = mod.exports.get(name)
  if (own?.from)
    return own.name === '*' ? { path: own.from, name: '*' } : exportOf(own.from, own.name)
  if (own) {
    const imported = mod.imports.get(own.local)
    if (imported && !mod.decls.has(own.local)) return importedDecl(imported)
    return { path, name: own.local }
  }
  for (const star of mod.stars) {
    const hit = star && name !== 'default' ? exportOf(star, name, seen) : null
    if (hit) return hit
  }
  return null
}

const importedDecl = ({ from, name }) =>
  name === '*' ? { path: from, name: '*' } : exportOf(from, name)

/** Every exported declaration of a file (a namespace import, `import()`). */
export function allExports(path, seen = new Set()) {
  if (seen.has(path)) return []
  seen.add(path)
  const mod = moduleOf(path)
  return [
    ...[...mod.exports.keys()].map((name) => exportOf(path, name)).filter(Boolean),
    ...mod.stars.filter(Boolean).flatMap((star) => allExports(star, seen)),
  ]
}

/** An object literal under `as const`, `satisfies` and parentheses; null for anything else. */
export function objectOf(node) {
  let at = ts.isVariableDeclaration(node) ? node.initializer : node
  while (
    at &&
    (ts.isAsExpression(at) || ts.isSatisfiesExpression(at) || ts.isParenthesizedExpression(at))
  )
    at = at.expression
  return at && ts.isObjectLiteralExpression(at) ? at : null
}

const propertyName = (p) =>
  p.name && (ts.isIdentifier(p.name) || ts.isStringLiteral(p.name)) ? p.name.text : null

/** A plain property of an object of constants (`KIT.card`), so one look does not bring them all. */
function propertyOf(node, name) {
  const object = objectOf(node)
  if (!object || object.properties.some((p) => ts.isSpreadAssignment(p))) return null
  return object.properties.find((p) => propertyName(p) === name) ?? null
}

/** A local of a function around `node` (a cut-out entry may use them): its declaration. */
function localDeclaration(node, name) {
  for (let at = node.parent; at; at = at.parent) {
    if (!ts.isBlock(at)) continue
    for (const s of at.statements) {
      if (ts.isFunctionDeclaration(s) && s.name?.text === name) return s
      if (!ts.isVariableStatement(s)) continue
      for (const d of s.declarationList.declarations)
        if (bindingNames(d.name).includes(name)) return d
    }
  }
  return null
}

/**
 * Walks the code reachable from a set of nodes and collects its strings.
 *
 * `cut(node, mod)` may answer a string for a property that belongs to another root (a section's
 * entry in a registry): the walk skips it. `typeRef(node)` may answer the root a property access
 * names (`theme.BlocksGroup`): it lands in `refs`.
 */
export function walkFrom(
  starts,
  { cut = () => false, typeRef = () => null, stop = () => false } = {},
) {
  const tokens = new Set()
  const refs = new Set()
  const seen = new Set()
  const files = new Set()
  const queue = [...starts]

  const reach = (path, name, property) => {
    if (stop(path)) return
    const mod = moduleOf(path)
    if (!files.has(path)) {
      files.add(path)
      for (const effect of mod.effects) queue.push({ mod, node: effect })
    }
    if (name === '*') {
      for (const e of allExports(path)) reach(e.path, e.name)
      return
    }
    const node = mod.decls.get(name)
    if (!node) return
    const only = property ? propertyOf(node, property) : null
    queue.push({ mod, node: only ?? node })
  }

  const visit = (mod, root, node) => {
    if (ts.isTypeNode(node) || (node !== root && cut(node, mod))) return
    if (ts.isImportDeclaration(node)) return
    const named = typeRef(node)
    if (named) refs.add(named)
    const isString = addTokens(node, tokens)
    if (isString && ts.isStringLiteral(node)) return
    if (ts.isCallExpression(node) && node.expression.kind === ts.SyntaxKind.ImportKeyword) {
      const target = node.arguments[0]
      const path =
        target && ts.isStringLiteral(target) ? resolveImport(mod.path, target.text) : null
      if (path) reach(path, '*')
      return
    }
    if (ts.isIdentifier(node)) {
      const parent = node.parent
      // A property's own name (`x.name`, `{ name: … }`) refers to nothing here.
      if (ts.isPropertyAccessExpression(parent) && parent.name === node) return
      if (ts.isPropertyAssignment(parent) && parent.name === node) return
      if (ts.isJsxAttribute(parent)) return
      const property =
        ts.isPropertyAccessExpression(parent) && parent.expression === node
          ? parent.name.text
          : null
      const local = localDeclaration(node, node.text)
      if (local) queue.push({ mod, node: local })
      else if (mod.decls.has(node.text)) reach(mod.path, node.text, property)
      else if (mod.imports.has(node.text)) {
        const target = importedDecl(mod.imports.get(node.text))
        if (target) reach(target.path, target.name, target.name === '*' ? null : property)
      }
      return
    }
    ts.forEachChild(node, (child) => visit(mod, root, child))
  }

  while (queue.length) {
    const { mod, node, path, name } = queue.pop()
    if (path) {
      reach(path, name)
      continue
    }
    if (seen.has(node)) continue
    seen.add(node)
    if (!files.has(mod.path)) {
      files.add(mod.path)
      for (const effect of mod.effects) queue.push({ mod, node: effect })
    }
    visit(mod, node, node)
  }
  return { tokens, refs, files }
}
