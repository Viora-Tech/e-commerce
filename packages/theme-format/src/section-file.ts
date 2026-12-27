/** SOURCE OF TRUTH: how a `.section` file splits into front matter, HTML body and its `<style>` (docs/theme-format.md). Pure. */
import { parseFrontMatter } from './front-matter'
import type { FormatError, SectionSchema } from './types'

export type SectionFile = {
  schema: SectionSchema
  /** The HTML between the closing `---` and the `<style>`. */
  body: string
  /** The CSS inside the trailing `<style>`, unscoped; empty when there is none. */
  style: string
  /** 1-based file line the body starts on (for template engine errors). */
  bodyLine: number
  errors: FormatError[]
}

const STYLE_AT_END = /<style>([\s\S]*?)<\/style>\s*$/

/** Splits and parses a whole `.section` file. Never throws: problems are in `errors`. */
export function parseSectionFile(source: string): SectionFile {
  const text = source.replace(/^\uFEFF/, '')
  const lines = text.split(/\r?\n/)
  if (lines[0]?.trim() !== '---') {
    return {
      schema: { name: '', settings: [], blocks: [], presets: [] },
      body: text,
      style: '',
      bodyLine: 1,
      errors: [
        {
          line: 1,
          column: 1,
          message:
            'A section file starts with a line of three dashes (---), then its settings, then another ---.',
        },
      ],
    }
  }
  const close = lines.findIndex((l, i) => i > 0 && l.trim() === '---')
  if (close === -1) {
    const parsed = parseFrontMatter(lines.slice(1).join('\n'), 2)
    return {
      ...parsed,
      body: '',
      style: '',
      bodyLine: lines.length + 1,
      errors: [
        ...parsed.errors,
        {
          line: 1,
          column: 1,
          message:
            'The settings at the top are never closed. Add a line of three dashes (---) after them.',
        },
      ],
    }
  }
  const { schema, errors } = parseFrontMatter(lines.slice(1, close).join('\n'), 2)
  const rest = lines.slice(close + 1).join('\n')
  const m = STYLE_AT_END.exec(rest)
  return {
    schema,
    body: m ? rest.slice(0, m.index).trimEnd() : rest.trimEnd(),
    style: m ? (m[1] ?? '').trim() : '',
    bodyLine: close + 2,
    errors,
  }
}
