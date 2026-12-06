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

  it('treats a row loaded from a leftover draft as unsaved', () => {
    const drafts = setup()
    drafts.prime([part('Draft') as never], [true])
    expect(drafts.compare([part('Draft') as never]).unsaved).toBe(true)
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
})
