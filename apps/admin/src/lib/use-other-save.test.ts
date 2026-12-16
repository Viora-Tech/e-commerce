// @vitest-environment jsdom
import { act, renderHook } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { changeCount } from './unsaved-changes'
import { useOtherSave } from './use-other-save'

const themes = vi.hoisted(() => ({ lastSaved: vi.fn() }))
vi.mock('@/lib/api-client', () => ({ api: { themes } }))

const LOADED = new Date('2026-12-15T10:00:00Z')
const LATER = new Date('2026-12-15T10:05:00Z')

beforeEach(() => {
  themes.lastSaved.mockReset()
})

describe('useOtherSave (frame 61)', () => {
  it('finds a save made after this editor loaded, and none when nothing changed', async () => {
    const { result } = renderHook(() => useOtherSave('t1', LOADED))
    themes.lastSaved.mockResolvedValue({ at: LOADED, by: 'Asha' })
    await act(async () => expect(await result.current.check()).toBeNull())
    themes.lastSaved.mockResolvedValue({ at: LATER, by: 'Asha' })
    await act(async () => expect(await result.current.check()).toEqual({ by: 'Asha', at: LATER }))
    expect(result.current.other?.by).toBe('Asha')
  })

  it('knows its own save, even when a question was on its way during it', async () => {
    const { result } = renderHook(() => useOtherSave('t1', LOADED))
    let answer: (v: unknown) => void = () => undefined
    themes.lastSaved.mockReturnValueOnce(new Promise((r) => (answer = r)))
    themes.lastSaved.mockResolvedValue({ at: LATER, by: 'Me' })
    await act(async () => {
      const asked = result.current.check()
      await result.current.saving(async () => undefined)
      answer({ at: LATER, by: 'Me' })
      expect(await asked).toBeNull()
      expect(await result.current.check()).toBeNull()
    })
    expect(result.current.other).toBeNull()
  })

  it('lets Save go on when the server does not answer', async () => {
    themes.lastSaved.mockRejectedValue(new Error('offline'))
    const { result } = renderHook(() => useOtherSave('t1', LOADED))
    await act(async () => expect(await result.current.check()).toBeNull())
  })
})

describe('changeCount', () => {
  const page = (...sections: [string, string][]) =>
    JSON.stringify({
      root: {},
      content: sections.map(([id, text]) => ({ type: 'T', props: { id, text } })),
    })

  it('counts edited, added and removed sections, and a move as one', () => {
    const saved = page(['a', '1'], ['b', '1'])
    expect(changeCount(saved, saved)).toBe(0)
    expect(changeCount(saved, page(['a', '2'], ['b', '1'], ['c', '1']))).toBe(2)
    expect(changeCount(saved, page(['a', '2']))).toBe(2)
    expect(changeCount(saved, page(['b', '1'], ['a', '1']))).toBe(1)
  })
})
