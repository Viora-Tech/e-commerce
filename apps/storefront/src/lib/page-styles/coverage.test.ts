import { globSync, readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { createBlocksConfig } from '@commerce/blocks/puck'
import { beforeAll, describe, expect, it } from 'vitest'
import { buildPageStyles } from '../../../scripts/page-styles/build.mjs'
import type { PageStylesData } from './filter'

/** The real build, read from the real source: every section and every page must be in it. */

const STORE = fileURLToPath(new URL('../../app/-s/[storeId]/', import.meta.url))

describe('page stylesheets cover', () => {
  let data: PageStylesData
  beforeAll(async () => {
    data = (await buildPageStyles()).data
  }, 180_000)

  const has = (unit: string, name: string) =>
    data.units[unit]?.includes(data.classes.indexOf(name)) ?? false

  it('every section and block type', () => {
    const types = Object.keys(createBlocksConfig(async () => []).components)
    expect(types.filter((type) => !data.units[`type:${type}`])).toEqual([])
  })

  it('every app with blocks or embeds', () => {
    for (const id of ['loyalty', 'reviews', 'emi-pay-later', 'back-in-stock', 'core'])
      expect(data.units, id).toHaveProperty([`app:${id}`])
  })

  it('what opens only after a click', () => {
    expect(has('shell', 'cart-drawer__content')).toBe(true)
    expect(has('type:Header', 'header-drawer')).toBe(true)
  })

  it('few classes whose use the build could not trace', () => {
    expect(data.always.length).toBeLessThan(250)
  })

  it('every page under the store layout links its stylesheet', () => {
    const links = /<PageStyles\b|\brenderTemplate\(|<SystemPanel\b/
    const covered = (file: string): boolean => {
      if (links.test(readFileSync(join(STORE, file), 'utf8'))) return true
      for (let dir = dirname(file); dir !== '.'; dir = dirname(dir)) {
        try {
          if (links.test(readFileSync(join(STORE, dir, 'layout.tsx'), 'utf8'))) return true
        } catch {
          // No layout at this level.
        }
      }
      return false
    }
    const draws = (file: string) => /<[A-Za-z]+[\s/>]/.test(readFileSync(join(STORE, file), 'utf8'))
    const pages = globSync('**/page.tsx', { cwd: STORE })
    expect(pages.length).toBeGreaterThan(25)
    expect(pages.filter((file) => draws(file) && !covered(file))).toEqual([])
  })
})
