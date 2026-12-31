/**
 * Sweep: the storefront image's Next cache folder (`.next/cache`, where next/image keeps resized
 * pictures) is writable by any user. The deploy platform runs the app as its own uid (10001),
 * not the image's `nextjs` user, so a folder only `nextjs` owns fails every write with
 * "EACCES: permission denied, mkdir '/app/apps/storefront/.next/cache/images'" (31 Dec 2026).
 * Text-based on purpose, like the deploy-compose sweep.
 */
import { readFileSync } from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import { ROOT } from './walk'

const DOCKERFILE = readFileSync(path.join(ROOT, 'apps/storefront/Dockerfile'), 'utf8')

/** The runner stage's lines (after the last `FROM`), comments dropped. */
function runnerLines(): string[] {
  const start = DOCKERFILE.lastIndexOf('\nFROM ')
  return DOCKERFILE.slice(start)
    .split('\n')
    .filter((l) => !l.trimStart().startsWith('#'))
}

describe('sweep: storefront-image-cache', () => {
  it('creates .next/cache and lets any uid write in it', () => {
    const run = runnerLines().find((l) => l.includes('mkdir -p apps/storefront/.next/cache'))
    expect(run, 'the runner stage must create apps/storefront/.next/cache').toBeDefined()
    expect(run).toMatch(/chmod (-R )?(a\+rwX|1?777) apps\/storefront\/\.next\/cache/)
  })

  it('makes it writable before the image drops to its non-root user', () => {
    const lines = runnerLines()
    const fix = lines.findIndex((l) => l.includes('apps/storefront/.next/cache'))
    const user = lines.findIndex((l) => l.startsWith('USER '))
    expect(fix).toBeGreaterThanOrEqual(0)
    expect(user).toBeGreaterThan(fix)
  })
})
