/** The CSS a page downloads: its own stylesheet, written from the source as it is now. */
import { gzipSync } from 'node:zlib'
import { writeSheet } from '../../src/lib/page-styles/filter.ts'
import { buildPageStyles } from '../page-styles/build.mjs'

export async function measureCss(pages) {
  const { data } = await buildPageStyles()
  const names = Object.keys(data.units)
  return pages.map(({ name, route, types }) => {
    const units = ['shell', route, ...types.map((type) => `type:${type}`)].map((unit) => {
      const at = names.indexOf(unit)
      if (at < 0) throw new Error(`${name}: the stylesheet build knows no "${unit}"`)
      return at
    })
    return { name, bytes: gzipSync(writeSheet(data, { units, extra: [], sections: true })).length }
  })
}
