import { describe, expect, it } from 'vitest'
import { pageEdits } from './page-edits'

/** SOURCE OF TRUTH: `convert-home.ts` never writes over a merchant's unsaved edit. WHAT which draft differences count as one. No database. */

const defaultsOf = (type: string) =>
  ({ Card: { plate: false, font: 'body', look: { size: 'small' } }, Count: { text: 'n' } })[type]

const page = (...blocks: unknown[]) => ({
  root: {},
  content: [{ type: 'Group', props: { id: 'g', content: blocks } }],
})
const card = (props = {}) => ({ type: 'Card', props: { id: 'c', title: 'Mice', ...props } })
const edits = (saved: unknown, draft: unknown) => pageEdits(saved, draft, defaultsOf)

describe('pageEdits', () => {
  it('ignores looked-up values and settings filled in with their own default', () => {
    expect(
      edits(
        page(card(), { type: 'Count', props: { id: 'n', text: 'n' } }),
        page(card({ plate: false, font: 'body', look: { size: 'small' } }), {
          type: 'Count',
          props: { text: 'n', id: 'n', total: 97 },
        }),
      ),
    ).toEqual([])
  })

  it('reports a filled-in setting that is not its default', () => {
    expect(edits(page(card()), page(card({ plate: true })))).toEqual([
      '/content/0/props/content/0/props/plate',
    ])
  })

  it('reports a saved setting put back to its default', () => {
    expect(edits(page(card({ plate: true })), page(card({ plate: false })))).toHaveLength(1)
    expect(edits(page(card({ plate: true })), page(card()))).toHaveLength(1)
  })

  it('reports changed words and a setting the block does not have', () => {
    expect(edits(page(card()), page(card({ title: 'Pads' })))).toHaveLength(1)
    expect(edits(page(card()), page(card({ extra: '' })))).toHaveLength(1)
    expect(
      edits(
        page({ type: 'Gone', props: { id: 'x' } }),
        page({ type: 'Gone', props: { id: 'x', plate: false } }),
      ),
    ).toHaveLength(1)
  })

  it('reports a block added, removed or moved', () => {
    const other = { type: 'Count', props: { id: 'n', text: 'n' } }
    expect(edits(page(card()), page(card(), other))).not.toEqual([])
    expect(edits(page(card(), other), page(card()))).not.toEqual([])
    expect(edits(page(card(), other), page(other, card()))).not.toEqual([])
  })

  it('only treats a looked-up name as looked up on a block', () => {
    expect(edits({ root: { total: 1 } }, { root: { total: 2 } })).toEqual(['/root/total'])
  })
})
