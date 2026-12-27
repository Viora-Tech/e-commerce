import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { buildCases } from './fixtures/generate'

// The shared fixtures the Rust port reads too (apps/storefront-rs/src/jinja). If this fails after
// a parser change, run `bun test/fixtures/generate.ts` and commit cases.json with it.
describe('shared parser fixtures', () => {
  it('cases.json is what this parser gives today', () => {
    const stored = JSON.parse(readFileSync(new URL('./fixtures/cases.json', import.meta.url), 'utf8'))
    expect(stored).toEqual(buildCases())
  })
})
