/** Writes cases.json from inputs.ts with this package's own output (see inputs.ts). */
import { writeFileSync } from 'node:fs'
import { parseFrontMatter, parseSectionFile, scopeClass, scopeCss } from '../../src'
import { css, docExamples, frontMatter, scopeClasses, sectionFiles } from './inputs'

export function buildCases() {
  return {
    frontMatter: Object.entries(frontMatter).map(([name, text]) => ({
      name,
      text,
      expected: JSON.parse(JSON.stringify(parseFrontMatter(text, 2))),
    })),
    sectionFiles: Object.entries({ ...sectionFiles, ...docExamples() }).map(([name, source]) => ({
      name,
      source,
      expected: JSON.parse(JSON.stringify(parseSectionFile(source))),
    })),
    css: Object.entries(css).map(([name, [input, scope]]) => ({
      name,
      input,
      scope,
      expected: scopeCss(input, scope),
    })),
    scopeClass: scopeClasses.map((input) => ({ input, expected: scopeClass(input) })),
  }
}

if (import.meta.main) {
  writeFileSync(new URL('./cases.json', import.meta.url), `${JSON.stringify(buildCases(), null, 2)}\n`)
  console.log('wrote cases.json')
}
