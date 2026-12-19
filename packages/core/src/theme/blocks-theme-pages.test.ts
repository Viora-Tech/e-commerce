/** SOURCE OF TRUTH: Blocks theme start pages tests — WHAT: the pages a new Blocks theme is made with / WHY: two nodes with one id break Layers and the canvas */
import { describe, expect, it } from 'vitest'
import { treeIds, walkTree } from './block-tree'
import { BLOCKS_START_PAGES, blocksPageTemplate, blocksStartPage } from './blocks-theme-pages'
import type { StoredBlock } from './nested-blocks'

const rowNames = (blocks: unknown[]) => {
  const out: string[] = []
  for (const b of blocks)
    walkTree(b as StoredBlock, (node) => out.push(String(node.props._name ?? node.type)))
  return out
}

describe('the pages a new Blocks theme is made with', () => {
  it('never repeats an id on a page', () => {
    for (const key of BLOCKS_START_PAGES) {
      const ids = (blocksStartPage(key).content as StoredBlock[]).flatMap((b) => [...treeIds(b)])
      expect(new Set(ids).size, key).toBe(ids.length)
    }
  })

  it('has the cart as items, a summary with its four rows, then related products', () => {
    const names = rowNames(blocksStartPage('cart').content)
    const summary = names.indexOf('Cart summary')
    expect(names.indexOf('Cart items')).toBeGreaterThan(-1)
    expect(names.slice(summary + 1, summary + 5)).toEqual([
      'Subtotal',
      'BlocksFreeShipping',
      'BlocksCheckoutButton',
      'BlocksPaymentIcons',
    ])
    expect(names).toContain('You may also like')
  })

  it('leaves older themes on the page they drew: no new row in their cart', () => {
    const names = rowNames(blocksPageTemplate('cart')?.content ?? [])
    expect(names).not.toContain('BlocksPaymentIcons')
    expect(names).not.toContain('You may also like')
    expect(blocksPageTemplate('article')).toBeNull()
    expect(blocksPageTemplate('not_found')).toBeNull()
  })
})
