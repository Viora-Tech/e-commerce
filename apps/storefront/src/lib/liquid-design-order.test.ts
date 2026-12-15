// @vitest-environment jsdom
import { describe, expect, it } from 'vitest'
import { dropSecondCopies, reorderSections } from './liquid-design-mode'

/** SOURCE OF TRUTH: section order on Customize's canvas. WHAT the page follows the editor's order with the fewest moves, and a section drawn twice after a refetch keeps the copy the theme's scripts run on. WHY our own sections now sit among an imported theme's. jsdom only. */

const page = (...ids: string[]) => {
  document.body.innerHTML = `<main>${ids
    .map((id) => (id.startsWith('<') ? id : `<div id="shopify-section-${id}"></div>`))
    .join('')}</main>`
}
const order = () =>
  [...document.querySelectorAll('[id^="shopify-section-"]')].map((el) => el.id.slice(16))

/** The sections that fired `shopify:section:reorder` while `run` ran. */
const reordered = (run: () => void) => {
  const ids: string[] = []
  const note = (e: Event) => ids.push((e as CustomEvent<{ sectionId: string }>).detail.sectionId)
  document.addEventListener('shopify:section:reorder', note)
  run()
  document.removeEventListener('shopify:section:reorder', note)
  return ids
}

describe('reorderSections', () => {
  it('moves one section down or up, and only it', () => {
    page('a', 'b', 'c')
    expect(reordered(() => reorderSections(document, ['a', 'c', 'b']))).toHaveLength(1)
    expect(order()).toEqual(['a', 'c', 'b'])
    page('a', 'b', 'c')
    expect(reordered(() => reorderSections(document, ['c', 'a', 'b']))).toEqual(['c'])
    expect(order()).toEqual(['c', 'a', 'b'])
  })

  it('leaves a page already in order alone, whatever sits between the sections', () => {
    page('a', '<style></style>', 'removed', 'b')
    expect(reordered(() => reorderSections(document, ['a', 'b']))).toEqual([])
    expect(order()).toEqual(['a', 'removed', 'b'])
  })
})

describe('dropSecondCopies', () => {
  it('keeps the copy the editor drew', () => {
    page('a', 'b', 'a')
    const kept = document.querySelectorAll('[id="shopify-section-a"]')[1] as Element
    dropSecondCopies(document, new Map([['a', kept]]))
    expect(order()).toEqual(['b', 'a'])
    expect(kept.isConnected).toBe(true)
  })
})
