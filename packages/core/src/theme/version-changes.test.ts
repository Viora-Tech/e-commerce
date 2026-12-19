/** SOURCE OF TRUTH: version changes tests — WHAT: the sections a saved version added, removed and edited / WHY: Version history prints them */
import { describe, expect, it } from 'vitest'
import { mergeChanges, versionChanges } from './version-changes'

const page = (...sections: [string, string, Record<string, unknown>?][]) => ({
  root: { props: {} },
  content: sections.map(([type, id, props]) => ({ type, props: { id, ...props } })),
})

describe('versionChanges', () => {
  it('names added, removed and edited sections by type, once each', () => {
    const older = page(['Hero', 'a', { title: 'Hi' }], ['Faq', 'b'], ['Faq', 'c'])
    const newer = page(['Hero', 'a', { title: 'Hello' }], ['ImageWithText', 'd'])
    expect(versionChanges(older, newer)).toEqual({
      added: ['ImageWithText'],
      removed: ['Faq'],
      edited: ['Hero'],
    })
  })

  it('reads key order as no change, and the first version as all added', () => {
    expect(
      versionChanges(page(['Hero', 'a', { x: 1, y: 2 }]), page(['Hero', 'a', { y: 2, x: 1 }])),
    ).toEqual({ added: [], removed: [], edited: [] })
    expect(versionChanges(null, page(['Hero', 'a'])).added).toEqual(['Hero'])
  })

  it('merges the templates of one save', () => {
    expect(
      mergeChanges([
        { added: ['Hero'], removed: [], edited: ['Header'] },
        { added: ['Hero', 'Faq'], removed: [], edited: [] },
      ]),
    ).toEqual({ added: ['Hero', 'Faq'], removed: [], edited: ['Header'] })
  })
})
