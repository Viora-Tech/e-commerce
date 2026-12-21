import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'

/**
 * `section-parts.ts` and `app-parts.ts` stand in for `@commerce/blocks/parts` and
 * `@commerce/blocks/app-parts` in the storefront build (`next.config.ts`). A part missing on one
 * side is undefined at run time in the other, which no type check sees.
 */
const BLOCKS = join(__dirname, '../../../../packages/blocks/src')
const read = (file: string) => readFileSync(file, 'utf8')

/** `family/Name` for every part a barrel of plain exports offers. */
function plainParts(barrel: string): string[] {
  const families = [...read(join(BLOCKS, barrel)).matchAll(/from '\.\/parts\/([\w-]+)'/g)]
  return families
    .flatMap(([, family]) =>
      [...read(join(BLOCKS, 'parts', `${family}.ts`)).matchAll(/export \{([^}]+)\}/g)].flatMap(
        ([, names]) =>
          (names as string)
            .split(',')
            .map((n) => n.trim().split(' as ').pop())
            .filter(Boolean)
            .map((n) => `${family}/${n}`),
      ),
    )
    .sort()
}

/** The same for the file of `dynamic()` parts; the name must be the one it takes from the family. */
function splitParts(file: string): string[] {
  const source = read(join(__dirname, file))
  const parts = [
    ...source.matchAll(
      /export const (\w+) = dynamic\(\(\) =>\s*import\('@commerce\/blocks\/parts\/([\w-]+)'\)\.then\(\(m\) => m\.(\w+)\),?\s*\)/g,
    ),
  ]
  expect(parts.length).toBe(source.match(/^export /gm)?.length)
  for (const [, name, , taken] of parts) expect(taken).toBe(name)
  return parts.map(([, name, family]) => `${family}/${name}`).sort()
}

describe('section parts', () => {
  it('offers the same parts in the storefront as the plain barrels', () => {
    expect(splitParts('section-parts.ts')).toEqual(plainParts('parts.ts'))
    expect(splitParts('app-parts.ts')).toEqual(plainParts('app-parts.ts'))
  })

  it('lists every family in one of the two barrels', () => {
    const files = readdirSync(join(BLOCKS, 'parts')).map((f) => f.replace('.ts', ''))
    const listed = ['parts.ts', 'app-parts.ts'].flatMap((b) =>
      [...read(join(BLOCKS, b)).matchAll(/from '\.\/parts\/([\w-]+)'/g)].map(([, f]) => f),
    )
    expect(listed.sort()).toEqual(files.sort())
  })

  it('keeps a direct import of a part out of the server files in blocks', () => {
    const parts = new Set(
      readdirSync(join(BLOCKS, 'parts')).flatMap((f) =>
        [...read(join(BLOCKS, 'parts', f)).matchAll(/from '\.\.\/([^']+)'/g)].map(([, p]) =>
          join(BLOCKS, p as string),
        ),
      ),
    )
    const direct: string[] = []
    for (const entry of readdirSync(BLOCKS, { recursive: true, withFileTypes: true })) {
      if (!entry.isFile() || !/\.tsx?$/.test(entry.name) || /\.test\./.test(entry.name)) continue
      const file = join(entry.parentPath, entry.name)
      if (entry.parentPath === join(BLOCKS, 'parts')) continue
      const source = read(file)
      if (/^['"]use client['"]/.test(source)) continue
      for (const [, path] of source.matchAll(/^import (?!type\b)[^'"]*?from '(\.[^']+)'/gm)) {
        if (parts.has(join(entry.parentPath, path as string))) direct.push(`${entry.name}: ${path}`)
      }
    }
    expect(direct).toEqual([])
  })
})
