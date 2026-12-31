import { readdirSync, readFileSync } from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'

/**
 * Areas whose screens are already off Next (see lib/navigation.ts). They are shared with the
 * admin SPA, so a direct `next/navigation` or `next/link` import here would tie them back to Next.
 * Add a folder once its area is converted.
 */
const CONVERTED = [
  'components/orders',
  'components/drafts',
  'components/returns',
  'components/shipments',
  'components/abandoned',
]

const NEXT_IMPORT = /from ['"]next\/(navigation|link)['"]/

const src = path.resolve(import.meta.dirname, '..')

/** Every non-test source file under a folder. */
function sources(dir: string): string[] {
  return readdirSync(path.join(src, dir), { recursive: true, encoding: 'utf8' })
    .filter((f) => /\.tsx?$/.test(f) && !/\.test\.tsx?$/.test(f))
    .map((f) => path.join(dir, f).replaceAll('\\', '/'))
}

describe('screens moved off Next', () => {
  it('import the router from @/lib/navigation and links from @/components/layout/link', () => {
    const offenders = CONVERTED.flatMap(sources).filter((f) =>
      NEXT_IMPORT.test(readFileSync(path.join(src, f), 'utf8')),
    )
    expect(offenders).toEqual([])
  })
})
