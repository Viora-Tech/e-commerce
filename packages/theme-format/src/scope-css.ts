/**
 * SOURCE OF TRUTH: how a section's `<style>` is scoped (docs/theme-format.md §3).
 * WHAT every selector gets the section's class in front (`.title` → `.s-hero .title`); rules
 * inside `@media`, `@supports`, `@container` and `@layer` too; `@keyframes`, `@font-face` and
 * the like are left as they are. `:scope`, `:root`, `html` and `body` mean the section itself.
 * Pure; a small hand parser, enough for theme CSS (no new dependency).
 */

const RECURSE = new Set(['media', 'supports', 'container', 'layer', 'document'])

/** The class a section file's CSS is scoped to: `hero.section` → `s-hero`. */
export function scopeClass(fileName: string): string {
  const base = fileName.replace(/^.*[\\/]/, '').replace(/\.section$/, '')
  return `s-${base.replace(/[^A-Za-z0-9_-]/g, '-')}`
}

/** Index of the `}` matching the `{` at `open`, skipping strings. */
function matching(css: string, open: number): number {
  let depth = 0
  for (let i = open; i < css.length; i++) {
    const c = css[i]
    if (c === '"' || c === "'") {
      const end = css.indexOf(c, i + 1)
      i = end === -1 ? css.length : end
    } else if (c === '{') depth++
    else if (c === '}' && --depth === 0) return i
  }
  return css.length
}

/** Splits a selector list on commas outside brackets and strings. */
function splitSelectors(list: string): string[] {
  const out: string[] = []
  let depth = 0
  let start = 0
  for (let i = 0; i < list.length; i++) {
    const c = list[i]
    if (c === '(' || c === '[') depth++
    else if (c === ')' || c === ']') depth--
    else if (c === ',' && depth === 0) {
      out.push(list.slice(start, i))
      start = i + 1
    }
  }
  out.push(list.slice(start))
  return out.map((s) => s.trim()).filter(Boolean)
}

function scopeSelector(sel: string, scope: string): string {
  if (sel.includes(':scope')) return sel.replaceAll(':scope', scope)
  const own = /^(?::root|html|body)(?![\w-])/.exec(sel)
  if (own) return scope + sel.slice(own[0].length)
  return `${scope} ${sel}`
}

function scopeBlock(css: string, scope: string): string {
  const out: string[] = []
  let i = 0
  while (i < css.length) {
    const brace = css.indexOf('{', i)
    const semi = css.indexOf(';', i)
    if (brace === -1 && semi === -1) break
    if (semi !== -1 && (brace === -1 || semi < brace)) {
      const stmt = css.slice(i, semi).trim()
      if (stmt) out.push(`${stmt};`)
      i = semi + 1
      continue
    }
    const prelude = css.slice(i, brace).trim()
    const close = matching(css, brace)
    const inner = css.slice(brace + 1, close).trim()
    i = close + 1
    if (prelude.startsWith('@')) {
      const name = /^@([\w-]+)/.exec(prelude)?.[1]?.toLowerCase() ?? ''
      out.push(
        RECURSE.has(name) ? `${prelude}{${scopeBlock(inner, scope)}}` : `${prelude}{${inner}}`,
      )
    } else if (prelude) {
      const sels = splitSelectors(prelude).map((s) => scopeSelector(s, `.${scope}`))
      out.push(`${sels.join(',')}{${inner}}`)
    }
  }
  return out.join('\n')
}

/** `css` with every rule scoped to `.${scope}` (a class name like `s-hero`, without the dot). */
export function scopeCss(css: string, scope: string): string {
  return scopeBlock(css.replace(/\/\*[\s\S]*?\*\//g, ''), scope)
}
