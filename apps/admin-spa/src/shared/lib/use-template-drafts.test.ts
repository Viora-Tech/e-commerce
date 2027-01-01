// @vitest-environment jsdom
import { renderHook } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import { api } from '@/lib/api-client'
import { useTemplateDrafts } from './use-template-drafts'

vi.mock('@/lib/api-client', () => ({
  api: { themes: { templates: { saveDraft: vi.fn(async () => undefined) } } },
}))

const part = (heading: string, template: 'header' | 'page' = 'page') => ({
  template,
  suffix: '',
  data: { root: { props: {} }, content: [{ type: 'RichText', props: { id: 'r', heading } }] },
})

describe('useTemplateDrafts unsaved state', () => {
  const setup = () => renderHook(() => useTemplateDrafts('t1', vi.fn())).result.current

  it('is saved again when an edit is undone back to the saved content', () => {
    const drafts = setup()
    drafts.prime([part('Saved') as never])
    expect(drafts.compare([part('Edited') as never])).toEqual({ stored: true, unsaved: 1 })
    expect(drafts.compare([part('Saved') as never])).toEqual({ stored: false, unsaved: 0 })
  })

  it('treats a leftover draft as unsaved only when it differs from the saved page', () => {
    const drafts = setup()
    drafts.prime([part('Draft') as never], [part('Saved') as never])
    expect(drafts.compare([part('Draft') as never]).unsaved).toBe(1)
    drafts.prime([part('Same') as never], [part('Same') as never])
    expect(drafts.compare([part('Same') as never]).unsaved).toBe(0)
  })

  it('takes the stored content as saved after Save', async () => {
    const drafts = setup()
    drafts.prime([part('Saved') as never])
    drafts.schedule([part('New') as never])
    await drafts.flush()
    drafts.markSaved()
    expect(drafts.compare([part('New') as never]).unsaved).toBe(0)
    expect(drafts.compare([part('Saved') as never]).unsaved).toBe(1)
  })

  it('is not an edit when a block only fills in what it works out on load', () => {
    const drafts = setup()
    const tabs = (labels?: string[]) => ({
      template: 'page' as const,
      suffix: '',
      data: {
        root: { props: {} },
        content: [
          {
            type: 'KitSection',
            props: {
              id: 's',
              content: [{ type: 'KitTabs', props: { id: 't', ...(labels ? { labels } : {}) } }],
            },
          },
        ],
      },
    })
    drafts.prime([tabs() as never])
    expect(drafts.compare([tabs(['Mice', 'Keyboards']) as never])).toEqual({
      stored: false,
      unsaved: 0,
    })
  })
})

describe('useTemplateDrafts without a connection', () => {
  it('keeps an edit it could not write and sends it on retry', async () => {
    const saveDraft = vi.mocked(api.themes.templates.saveDraft)
    const onError = vi.fn()
    const drafts = renderHook(() => useTemplateDrafts('t1', onError)).result.current
    drafts.prime([part('Saved') as never])
    saveDraft.mockClear()
    saveDraft.mockRejectedValueOnce(new Error('offline'))
    drafts.schedule([part('New') as never])
    expect(await drafts.flush()).toBe(false)
    expect(onError).toHaveBeenCalledOnce()
    expect(drafts.pending()).toBe(true)
    drafts.retry()
    expect(await drafts.flush()).toBe(true)
    expect(drafts.pending()).toBe(false)
    expect(saveDraft).toHaveBeenCalledTimes(2)
  })

  it('a newer edit made while the write failed is the one kept', async () => {
    vi.mocked(api.themes.templates.saveDraft).mockRejectedValueOnce(new Error('offline'))
    const drafts = renderHook(() => useTemplateDrafts('t1', vi.fn())).result.current
    drafts.prime([part('Saved') as never])
    drafts.schedule([part('First') as never])
    const first = drafts.flush()
    drafts.schedule([part('Second') as never])
    expect(await first).toBe(false)
    vi.mocked(api.themes.templates.saveDraft).mockClear()
    await drafts.flush()
    expect(api.themes.templates.saveDraft).toHaveBeenCalledWith(
      expect.objectContaining({ data: part('Second').data }),
    )
  })
})
