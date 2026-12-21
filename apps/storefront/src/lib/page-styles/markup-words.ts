import type { ThemeBundle } from '@commerce/core'

/**
 * Which of our classes an imported Shopify theme's own markup uses. Our stylesheet has always
 * reached that markup too (many class names are Zero Drift's), so a page of such a theme keeps
 * every rule its theme files can ask for. Read from the files, not from the page drawn now, so
 * what the theme's scripts and drawers add later is counted.
 */

/** Stands for what Liquid or a script fills in: `btn--{{ kind }}` is any class of that shape. */
const HOLE = '\u0000'
/** Styles and comments name classes without putting them on anything. */
const NOT_MARKUP =
  /<style\b[\s\S]*?<\/style>|\{%-?\s*(style|stylesheet|comment|doc|schema)\b[\s\S]*?\{%-?\s*end\1\s*-?%\}|<!--[\s\S]*?-->|\/\*[\s\S]*?\*\//g
const CLASS_ATTRIBUTE = /\bclass="[^"]*"/g
const FILLED = /\{\{[\s\S]*?\}\}|\{%[\s\S]*?%\}|\$\{[^}]*\}/g
/** What stands between two words of markup or code. */
const BETWEEN = /[\s"'`<>=,;(){}\\]+/
/** A word left open, for code to finish: `append: 'bar--' | append: mode`. */
const OPEN_END = /[-_]$/

/** The numbers of the classes `words` can name; a word with a hole stands for every fitting one. */
export class ClassIndex {
  private readonly numbers: Map<string, number>

  constructor(private readonly classes: readonly string[]) {
    this.numbers = new Map(classes.map((name, i) => [name, i]))
  }

  /** Classes named in source text (Liquid, JavaScript, HTML). */
  inSource(text: string): Set<number> {
    const out = new Set<number>()
    const shapes = new Set<string>()
    const read = (word: string) => {
      if (word.includes(HOLE)) shapes.add(word)
      else if (OPEN_END.test(word)) shapes.add(word + HOLE)
      this.add(word, out)
    }
    for (const word of text.replace(FILLED, HOLE).split(BETWEEN)) read(word)
    // And the words inside what was taken out: `{{ class | default: 'footer__social' }}`.
    for (const [filled] of text.matchAll(FILLED))
      for (const word of filled.split(BETWEEN)) read(word)
    for (const shape of shapes) this.addShape(shape, out)
    return out
  }

  /** Classes on the elements of finished HTML. */
  inHtml(html: string, out = new Set<number>()): Set<number> {
    for (const [, quoted] of html.matchAll(/\bclass="([^"]*)"/g))
      for (const word of (quoted ?? '').split(/\s+/)) this.add(word, out)
    return out
  }

  nameOf(i: number): string | undefined {
    return this.classes[i]
  }

  private add(word: string, out: Set<number>) {
    const i = this.numbers.get(word)
    if (i !== undefined) out.add(i)
  }

  private addShape(shape: string, out: Set<number>) {
    const parts = shape.split(HOLE)
    for (const part of parts) this.add(part, out)
    const [head = ''] = parts
    const tail = parts.at(-1) ?? ''
    if ((head + tail).replace(/[^A-Za-z]/g, '').length < 3) return
    this.classes.forEach((name, i) => {
      if (name.length >= head.length + tail.length && name.startsWith(head) && name.endsWith(tail))
        out.add(i)
    })
  }
}

/** The theme's files that can end up in a page: its sections, snippets, blocks and scripts. */
function themeFiles(bundle: ThemeBundle): Map<string, string[]> {
  const files = new Map<string, string[]>()
  const add = (name: string, text: string | null) => {
    if (text) files.set(name, [...(files.get(name) ?? []), text])
  }
  for (const [name, section] of bundle.sections) {
    add(name, section.source)
    // The wrapper's classes come from the schema, which is not markup.
    add(name, (section.schema as { class?: string } | null)?.class ?? null)
  }
  for (const [name, block] of bundle.blocks) add(name, block.source)
  for (const [name, source] of bundle.snippets) add(name, source)
  for (const file of bundle.assets.keys()) {
    if (file.endsWith('.js')) add(file, bundle.assetText(file))
  }
  return files
}

const RENDERED =
  /\b(?:render|include|sections?|content_for)\s+(?:['"]block['"]\s*,\s*type:\s*)?['"]([^'"]+)['"]/g
const SCRIPT = /['"`]([\w.-]+\.js)['"`]/g
/** Code that fetches a section's HTML, or includes a snippet by a variable: any quoted name counts. */
const BY_NAME = /\bsection_id\b|\bsections\s*[=:]|\binclude\s+[A-Za-z_]/
const QUOTED = /['"`]([^'"`\n]{2,200})['"`]/g

/** The names of theme files a piece of theme source brings to the page. */
function namesIn(text: string): string[] {
  const names = [...text.matchAll(RENDERED), ...text.matchAll(SCRIPT)].map((m) => m[1] ?? '')
  if (BY_NAME.test(text))
    for (const [, quoted] of text.replace(CLASS_ATTRIBUTE, ' ').matchAll(QUOTED))
      names.push(...(quoted ?? '').split(/[\s,=&?/|]+/))
  return names
}

/**
 * The text of every theme file these sections can bring: the layout, the sections, and what they
 * render, load or fetch, followed to the end.
 */
export function reachedThemeText(bundle: ThemeBundle, sections: Iterable<string>): string {
  const files = themeFiles(bundle)
  const seen = new Set<string>()
  const texts: string[] = []
  const open: string[] = [...sections]
  const read = (source: string) => {
    const text = source.replace(NOT_MARKUP, ' ')
    texts.push(text)
    open.push(...namesIn(text))
  }
  if (bundle.layout) read(bundle.layout)
  while (open.length) {
    const name = open.pop() as string
    if (seen.has(name)) continue
    seen.add(name)
    for (const text of files.get(name) ?? []) read(text)
  }
  return texts.join('\n')
}
