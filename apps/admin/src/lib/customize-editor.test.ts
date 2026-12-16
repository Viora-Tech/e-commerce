import { beforeEach, describe, expect, it, vi } from 'vitest'
import { keptSelection, leftoverDrafts } from './customize-editor'

const toast = vi.hoisted(() => ({ message: vi.fn() }))
vi.mock('sonner', () => ({ toast }))
vi.mock('@/lib/customize-canvas-motion', () => ({
  prefersReducedMotion: () => true,
  scrollToSection: () => undefined,
}))

beforeEach(() => toast.message.mockReset())

describe('leftoverDrafts', () => {
  const hindi = { leftoverTitle: 'पिछली बार के बदलाव', leftoverBody: 'सेव करें', discard: 'हटाएं' }

  it('names kept drafts in the admin language on the first load', () => {
    expect(leftoverDrafts([{ draft: false }, { draft: true }], true, () => undefined, hindi)).toBe(
      true,
    )
    expect(toast.message).toHaveBeenCalledWith(
      hindi.leftoverTitle,
      expect.objectContaining({ description: hindi.leftoverBody }),
    )
  })

  it('stays quiet on a later template switch', () => {
    expect(leftoverDrafts([{ draft: true }], false, () => undefined, hindi)).toBe(true)
    expect(toast.message).not.toHaveBeenCalled()
  })
})

describe('keptSelection (undo keeps what is selected)', () => {
  type Shown = Parameters<typeof keptSelection>[0]
  const shown = (ids: string[], index: number | null, inner: string[] = []) =>
    ({
      data: {
        root: {},
        zones: {},
        content: ids.map((id) => ({
          type: 'BlocksGroup',
          props: { id, content: inner.map((i) => ({ type: 'BlocksText', props: { id: i } })) },
        })),
      },
      ui: { itemSelector: index === null ? null : { index, zone: 'root:default-zone' } },
    }) as unknown as Shown

  it('finds the block by id where the step put it', () => {
    expect(keptSelection(shown(['a', 'b'], 1), shown(['b', 'a'], null))).toEqual({
      zone: 'root:default-zone',
      index: 0,
    })
    expect(keptSelection(shown(['a', 'b'], 1), shown(['a', 'b'], 0))?.index).toBe(1)
  })

  it('leaves the step alone when the block is gone, is still selected, or none was', () => {
    expect(keptSelection(shown(['a', 'b'], 1), shown(['a'], null))).toBeNull()
    expect(keptSelection(shown(['a', 'b'], 1), shown(['a', 'b'], 1))).toBeNull()
    expect(keptSelection(shown(['a'], null), shown(['a'], null))).toBeNull()
  })
})
