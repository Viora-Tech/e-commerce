/**
 * Exact-HTML cases for Blocks kit settings saved in a shape the editor never writes (Rust
 * `blocks/layout.rs` `columns`, `blocks/content_kit.rs` `timeline`): a Columns gap that is text,
 * blank, null, a flag, a list or out of range, and Timeline text that is a number, a flag, JSON
 * that is not Lexical, or HTML the sanitiser empties. React's `renderToString` of `renderBlock`
 * over the real `createBlocksConfig` components (no page data).
 *
 * Run a copy next to a copy of packages/blocks/src, as for `gen_blocks_product.tsx`:
 *
 *   sed 's#../../../../packages/blocks/src/#./src/#' <this file> > <dir>/gen-blocks-odd.tsx
 *   cd <dir> && bun --no-env-file gen-blocks-odd.tsx <out.json>
 */
import { writeFileSync } from 'node:fs'
import { renderToString } from 'react-dom/server'
import { createBlocksConfig } from '../../../../packages/blocks/src/puck-config'
import { renderBlock } from '../../../../packages/blocks/src/slots'

const [out] = process.argv.slice(2)
if (!out) throw new Error('usage: gen-blocks-odd.tsx <out.json>')

type Item = { type: string; props: Record<string, unknown> }

const config = createBlocksConfig(async () => [], {} as never, [], new Set<string>())
const components = config.components as never
const puck = { metadata: {}, isEditing: false, renderDropZone: () => null, dragRef: null }

const text = (body: string): Item => ({ type: 'BlocksText', props: { id: 'BlocksText-t', body } })
const column = (): Item => ({ type: 'BlocksGroup', props: { id: 'g', content: [text('<p>A</p>')] } })
const GAPS: unknown[] = [
  '24', '', ' 12 ', 'abc', '1e1', '0x10', '0b11', 'Infinity', '-Infinity', 'inf', 'NaN', '.5',
  '5.', '+7', '\u00a08\ufeff', null, true, false, [], [5], ['7'], [1, 2], [null], {}, -5, 200,
  0.333, 1e21, undefined,
]
const TEXTS: unknown[] = [
  5, 0, 2.5, true, false, null, '', '  ', '{"a":1}', '{"root":{"type":"x"}}', '{not json',
  '<script>x</script>', '<p><b>Bold</b> and <a href="/x">link</a></p>', 'Plain\nlines',
]

const CASES: [string, Item][] = [
  ...GAPS.map((gap, i): [string, Item] => [
    `columns-gap-${i}`,
    {
      type: 'KitColumns',
      props: { id: 'KitColumns-t', content: [column(), column()], columns: 2, ...(gap === undefined ? {} : { gap }) },
    },
  ]),
  ...TEXTS.map((t, i): [string, Item] => [
    `timeline-text-${i}`,
    {
      type: 'KitTimeline',
      props: {
        id: 'KitTimeline-t',
        entries: [{ when: '2026', title: 'Made', text: t, status: 'done' }],
        layout: i % 2 ? 'cards' : 'line',
      },
    },
  ]),
]

const results = CASES.map(([name, item]) => ({
  name,
  item,
  html: renderToString(renderBlock(item as never, components, puck) as never),
}))
writeFileSync(out, `${JSON.stringify(results, null, 1)}\n`)
console.log(`${results.length} cases`)
