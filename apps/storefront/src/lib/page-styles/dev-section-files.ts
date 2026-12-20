import 'server-only'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'

/**
 * Localhost only: the section files (`packages/blocks/src/styles/sections.css`) read from disk on
 * every request, so a change shows on reload. `globals.css` comes through Next there.
 */
export function devSectionFiles(): string {
  const folder = join(/* turbopackIgnore: true */ process.cwd(), '../../packages/blocks/src/styles')
  const read = (file: string) =>
    readFileSync(join(/* turbopackIgnore: true */ folder, file), 'utf8')
  return [...read('sections.css').matchAll(/@import "\.\/([^"]+\.css)";/g)]
    .map((m) => read(m[1] ?? ''))
    .join('\n')
}
