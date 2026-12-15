// @vitest-environment jsdom
import { renderHook } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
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
    expect(drafts.compare([part('Edited') as never])).toEqual({ stored: true, unsaved: true })
    expect(drafts.compare([part('Saved') as never])).toEqual({ stored: false, unsaved: false })
  })

  it('treats a leftover draft as unsaved only when it differs from the saved page', () => {
    const drafts = setup()
    drafts.prime([part('Draft') as never], [part('Saved') as never])
    expect(drafts.compare([part('Draft') as never]).unsaved).toBe(true)
    drafts.prime([part('Same') as never], [part('Same') as never])
    expect(drafts.compare([part('Same') as never]).unsaved).toBe(false)
  })

  it('takes the stored content as saved after Save', async () => {
    const drafts = setup()
    drafts.prime([part('Saved') as never])
    drafts.schedule([part('New') as never])
    await drafts.flush()
    drafts.markSaved()
    expect(drafts.compare([part('New') as never]).unsaved).toBe(false)
    expect(drafts.compare([part('Saved') as never]).unsaved).toBe(true)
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
      unsaved: false,
    })
  })
})
