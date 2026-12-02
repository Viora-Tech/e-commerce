import { isProcedure } from '@orpc/server'
import { describe, expect, it } from 'vitest'
import { FILE_PATHS } from '../src/client'
import { appRouter } from '../src/routers/_app'

// The client sends these on their own (a batch cannot carry a file); a renamed procedure would
// silently fall back to the slower retry, so every entry must still name a real procedure.
describe('FILE_PATHS', () => {
  it.each([...FILE_PATHS])('%s is a procedure of the app router', (path) => {
    const node = path
      .split('.')
      .reduce<unknown>((at, key) => (at as Record<string, unknown> | undefined)?.[key], appRouter)
    expect(isProcedure(node)).toBe(true)
  })
})
