import { readFileSync } from 'node:fs'
import path from 'node:path'
import { expect, it } from 'vitest'
import { BRAND_MARK_PATH } from '../src/lib/brand-mark'

it('draws the same Koomerce mark as the admin', () => {
  const root = path.resolve(import.meta.dirname, '../../..')
  for (const file of ['packages/ui/src/brand/koomerce-mark.tsx', 'apps/admin/src/app/icon.svg']) {
    expect(readFileSync(path.join(root, file), 'utf8')).toContain(BRAND_MARK_PATH)
  }
})
