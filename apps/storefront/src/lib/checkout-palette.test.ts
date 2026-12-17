import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'

const css = readFileSync(new URL('../app/checkout-palette.css', import.meta.url), 'utf8')

/** The `--ck-*` values of the block that starts with `selector`. */
function palette(selector: string): Record<string, string> {
  const from = css.indexOf(`${selector} {`)
  expect(from, `${selector} is in checkout-palette.css`).toBeGreaterThan(-1)
  const body = css.slice(from, css.indexOf('}', from)).replace(/\/\*[\s\S]*?\*\//g, '')
  return Object.fromEntries(
    [...body.matchAll(/(--ck-[a-z-]+):\s*([^;]+);/g)].map((m) => [
      m[1] ?? '',
      (m[2] ?? '').replace(/\s+/g, ' '),
    ]),
  )
}

describe('the dark checkout', () => {
  const chosen = palette(':root[data-theme="dark"] .ck')
  const device = palette(':root:not([data-theme]) .ck')

  it('sets the same colours whether the store or the device asks for dark', () => {
    // The summary card's glass was missing from the first: white text on light glass.
    expect(Object.keys(chosen).sort()).toEqual(Object.keys(device).sort())
  })

  it('gives the summary card the same glass in both', () => {
    for (const name of ['--ck-glass-blob', '--ck-glass-streak', '--ck-glass-fill']) {
      expect(chosen[name]).toBe(device[name])
    }
  })
})
