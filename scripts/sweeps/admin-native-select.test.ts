/**
 * Sweep: no browser dropdowns in the admin (owner, 1 Dec 2026). Every admin picker opens our
 * shadcn popover Select (`@commerce/ui/shadcn/select`): the same glass list, check mark and
 * keyboard handling everywhere. `NativeSelect` (`@commerce/ui/shadcn/native-select`) and a raw
 * `<select>` open the operating system's own menu instead, which looked out of place (the
 * Rollouts "Launch" kind picker was the one the owner hit).
 *
 * Fix: `Select` + `SelectTrigger` (id / aria-label / size / className go on the trigger) +
 * `SelectValue` + `SelectContent` + `SelectItem`. An option whose value is '' travels under a
 * stand-in such as `'__none__'`, because the Select keeps `null` for "nothing chosen".
 *
 * No allow-list: there were none left on the day the sweep was added. The storefront (affiliate
 * portal) still uses NativeSelect, so the component stays in packages/ui.
 */
import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { listFiles, toRel } from './walk'

const NATIVE_IMPORT = /['"]@commerce\/ui\/shadcn\/native-select['"]/
const RAW_SELECT = /<select[\s>]/

describe('sweep: admin-native-select', () => {
  it('admin pickers use the shadcn popover Select, never NativeSelect or a raw <select>', async () => {
    const files = await listFiles(['apps/admin/src', 'apps/admin-spa/src/shared'])
    const offenders: string[] = []
    for (const file of files) {
      if (!file.endsWith('.tsx')) continue
      const lines = readFileSync(file, 'utf8').split('\n')
      lines.forEach((line, i) => {
        if (NATIVE_IMPORT.test(line) || RAW_SELECT.test(line)) {
          offenders.push(`${toRel(file)}:${i + 1}: ${line.trim()}`)
        }
      })
    }
    expect(
      offenders,
      `use Select from @commerce/ui/shadcn/select (see scripts/sweeps/admin-native-select.test.ts):\n${offenders.join('\n')}`,
    ).toEqual([])
  })
})
