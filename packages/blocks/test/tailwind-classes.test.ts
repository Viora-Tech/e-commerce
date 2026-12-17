import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'

/**
 * Classes Tailwind accepts without a word and that then do nothing: sale prices stayed near-black
 * on dark and the theme's fields had no border (found on 16 Dec 2026).
 */
const SRC = join(__dirname, '../src')

const files = readdirSync(SRC, { recursive: true, encoding: 'utf8' }).filter((f) =>
  /\.tsx?$/.test(f),
)

/** Every match of `pattern` in the package's source, with the file it is in. */
const found = (pattern: RegExp) =>
  files.flatMap((f) =>
    (readFileSync(join(SRC, f), 'utf8').match(pattern) ?? []).map((hit) => `${f}: ${hit}`),
  )

describe('class names in the blocks source', () => {
  it('escape the underscores of a class inside a selector: String.raw and price\\_\\_current', () => {
    // A bare `_` in a selector is a space, so `[&_.price__current]` looks for a `<current>` tag.
    expect(found(/\[&[^\]\s'"`]*[a-z0-9]__[a-z][^\s'"`]*/g)).toEqual([])
  })

  it('use square brackets for a computed length', () => {
    // `border-(length:max(…))` becomes `var(max(…))`, which is not CSS: parentheses take only `--name`.
    expect(found(/[a-z]-\((?:length|color|image|number|percentage):(?!--)[^\s'"`]*/g)).toEqual([])
  })
})
