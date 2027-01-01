/**
 * Stops new plain HTML controls where a shadcn part exists (docs/conventions.md, "shadcn parts").
 * Run with `bun run lint:shadcn`. Exits 1 when a file holds more of them than
 * `scripts/plain-elements-baseline.json` allows; the ones that were there on 20 Dec 2026 stay.
 *
 * `--lower` writes smaller counts after a file was cleaned up (it never raises one), and
 * creates the baseline when there is none. A control that really must be plain gets a comment
 * with the reason on the line above: `plain-element-ok: <why>`.
 */
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import ts from 'typescript'

const ROOT = path.resolve(import.meta.dir, '..')
const BASELINE = path.join(import.meta.dir, 'plain-elements-baseline.json')
const OK_COMMENT = /plain-element-ok:\s*\S+/

/** Plain control → the part to use, from `@commerce/ui/shadcn/<file>`. */
const PARTS: Record<string, string> = {
  button: 'Button (button)',
  checkbox: 'Checkbox (checkbox) or Switch (switch)',
  dialog: 'Dialog (dialog), AlertDialog (alert-dialog) or Sheet (sheet)',
  input: 'Input (input) or InputGroupInput (input-group)',
  label: 'FieldLabel (field) or Label (label)',
  radio: 'RadioGroup (radio-group) or ToggleGroup (toggle-group)',
  select: 'Select (select) or Combobox (combobox)',
  table: 'Table (table)',
  textarea: 'Textarea (textarea)',
}

/** The shop keeps its own light buttons and fields, so only tick boxes, radios and selects count. */
const SCOPES: { root: string; kinds: Set<string> }[] = [
  { root: 'apps/admin/src', kinds: new Set(Object.keys(PARTS)) },
  // The screens both admins share (moved out of apps/admin/src, 2027-01-01).
  { root: 'apps/admin-spa/src/shared', kinds: new Set(Object.keys(PARTS)) },
  { root: 'apps/storefront/src', kinds: new Set(['checkbox', 'radio', 'select']) },
]

type Counts = Record<string, Record<string, number>>
type Hit = { kind: string; line: number }

function inputKind(node: ts.JsxOpeningElement | ts.JsxSelfClosingElement): string | null {
  for (const attr of node.attributes.properties) {
    if (!ts.isJsxAttribute(attr) || attr.name.getText() !== 'type') continue
    const init = attr.initializer
    const value =
      init && ts.isStringLiteral(init)
        ? init.text
        : init && ts.isJsxExpression(init) && init.expression && ts.isStringLiteral(init.expression)
          ? init.expression.text
          : ''
    if (value === 'hidden' || value === 'file') return null
    if (value === 'checkbox' || value === 'radio') return value
  }
  return 'input'
}

export function plainElements(file: string, text: string): Hit[] {
  const sf = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX)
  const lines = text.split('\n')
  const hits: Hit[] = []
  const visit = (n: ts.Node) => {
    if (ts.isJsxOpeningElement(n) || ts.isJsxSelfClosingElement(n)) {
      const tag = n.tagName.getText()
      const kind = tag === 'input' ? inputKind(n) : Object.hasOwn(PARTS, tag) ? tag : null
      const line = sf.getLineAndCharacterOfPosition(n.getStart()).line
      if (kind && !OK_COMMENT.test(lines[line - 1] ?? '')) hits.push({ kind, line: line + 1 })
    }
    ts.forEachChild(n, visit)
  }
  visit(sf)
  return hits
}

async function scan(): Promise<Map<string, Hit[]>> {
  const found = new Map<string, Hit[]>()
  for (const { root, kinds } of SCOPES) {
    for await (const rel of new Bun.Glob('**/*.tsx').scan({ cwd: path.join(ROOT, root) })) {
      if (rel.endsWith('.test.tsx')) continue
      const file = `${root}/${rel.replaceAll('\\', '/')}`
      const text = readFileSync(path.join(ROOT, file), 'utf8')
      if (!/<(button|dialog|input|label|select|table|textarea)\b/.test(text)) continue
      const hits = plainElements(file, text).filter((h) => kinds.has(h.kind))
      if (hits.length) found.set(file, hits)
    }
  }
  return found
}

function countKinds(hits: Hit[]): Record<string, number> {
  const counts: Record<string, number> = {}
  for (const { kind } of hits.toSorted((a, b) => a.kind.localeCompare(b.kind))) {
    counts[kind] = (counts[kind] ?? 0) + 1
  }
  return counts
}

function lowered(now: Counts, before: Counts | null): Counts {
  if (!before) return now
  const next: Counts = {}
  for (const [file, kinds] of Object.entries(before)) {
    const kept = Object.entries(kinds)
      .map(([kind, n]) => [kind, Math.min(n, now[file]?.[kind] ?? 0)] as const)
      .filter(([, n]) => n > 0)
    if (kept.length) next[file] = Object.fromEntries(kept)
  }
  return next
}

async function main(): Promise<number> {
  const found = await scan()
  const now: Counts = Object.fromEntries(
    [...found].sort(([a], [b]) => a.localeCompare(b)).map(([f, hits]) => [f, countKinds(hits)]),
  )
  const before: Counts | null = existsSync(BASELINE)
    ? JSON.parse(readFileSync(BASELINE, 'utf8'))
    : null

  if (process.argv.includes('--lower')) {
    writeFileSync(BASELINE, `${JSON.stringify(lowered(now, before), null, 2)}\n`)
  }
  const allowed: Counts = JSON.parse(readFileSync(BASELINE, 'utf8'))

  let errors = 0
  for (const [file, kinds] of Object.entries(now)) {
    for (const [kind, count] of Object.entries(kinds)) {
      const max = allowed[file]?.[kind] ?? 0
      if (count <= max) continue
      errors += 1
      const at = (found.get(file) ?? []).filter((h) => h.kind === kind).map((h) => h.line)
      console.log(
        `error ${file}:${at.join(',')}  ${count} plain ${kind}, ${max} allowed: use ${PARTS[kind]} from @commerce/ui/shadcn`,
      )
    }
  }
  const total = [...found.values()].reduce((sum, hits) => sum + hits.length, 0)
  console.log(`${total} older plain controls in ${found.size} files, ${errors} error(s)`)
  return errors > 0 ? 1 : 0
}

if (import.meta.main) process.exit(await main())
