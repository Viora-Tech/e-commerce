/**
 * Exact-HTML cases for a store policy on a Blocks theme (Rust `render/policy.rs`
 * `blocks_policy_main_html`): React's own `PolicyPage` (`components/policies/policy-page.tsx`,
 * what `/policies/<type>` draws inside the layout's `<main>`), through `renderToString`.
 *
 * Bun reads the `@/` alias from apps/storefront's tsconfig, so run a copy that sits there (imports
 * pointed at `./src/`), with that app's node_modules installed:
 *
 *   sed 's#../../../storefront/src/#./src/#' <this file> > apps/storefront/gen-blocks-policy.tsx
 *   cd apps/storefront && bun --no-env-file gen-blocks-policy.tsx <out.json>
 */
import { writeFileSync } from 'node:fs'
import { createElement } from 'react'
import { renderToString } from 'react-dom/server'
import PolicyPage from '../../../storefront/src/components/policies/policy-page'

const [out] = process.argv.slice(2)
if (!out) throw new Error('usage: gen_blocks_policy.tsx <out.json>')

const lexical = {
  root: {
    type: 'root',
    children: [
      {
        type: 'paragraph',
        children: [{ type: 'text', text: 'Refunds within 7 days & more <words>.', format: 0 }],
      },
      {
        type: 'heading',
        tag: 'h2',
        children: [{ type: 'text', text: 'Damaged items', format: 0 }],
      },
      {
        type: 'paragraph',
        children: [
          { type: 'text', text: 'Bold', format: 1 },
          { type: 'text', text: ' then plain', format: 0 },
        ],
      },
      {
        type: 'list',
        listType: 'bullet',
        children: [
          { type: 'listitem', children: [{ type: 'text', text: 'One', format: 0 }] },
          {
            type: 'listitem',
            children: [
              {
                type: 'link',
                url: 'mailto:help@shop.in',
                children: [{ type: 'text', text: 'Mail us', format: 0 }],
              },
            ],
          },
        ],
      },
    ],
  },
}

const cases = [
  { name: 'lexical', title: 'Refund policy', body: lexical, updatedAt: '2026-12-30T19:00:00Z' },
  {
    name: 'lexical-string',
    title: 'Shipping',
    body: JSON.stringify(lexical),
    updatedAt: '2026-09-05T20:00:00Z',
  },
  {
    name: 'plain-text',
    title: 'Shop\'s "terms" <now>',
    body: 'Line one\r\n\nLine & two',
    updatedAt: '2026-01-01T00:00:00Z',
  },
  { name: 'empty', title: 'Privacy', body: '', updatedAt: '2026-06-15T12:30:00Z' },
  { name: 'null', title: 'Contact', body: null, updatedAt: '2026-03-31T18:29:59Z' },
]

const results = cases.map((c) => ({
  ...c,
  html: renderToString(
    createElement(PolicyPage, { title: c.title, body: c.body, updatedAt: new Date(c.updatedAt) }),
  ),
}))
writeFileSync(out, JSON.stringify(results, null, 1))
console.log(`${results.length} cases`)
