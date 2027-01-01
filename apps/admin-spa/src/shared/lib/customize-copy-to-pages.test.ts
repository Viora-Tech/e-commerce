import type { TemplateData, TemplateSection } from '@commerce/core/theme'
import { describe, expect, it, vi } from 'vitest'
import { api } from '@/lib/api-client'
import { copyToPages, pageWords, undoCopyToPages, withCopy } from './customize-copy-to-pages'

vi.mock('@/lib/api-client', () => ({
  api: { themes: { templates: { get: vi.fn(), saveDraft: vi.fn(async () => undefined) } } },
}))

const section = (id: string, hidden = false): TemplateSection => ({
  type: 'RichText',
  props: { id, ...(hidden ? { _hidden: true } : {}) },
})
const page = (content: TemplateSection[]): TemplateData => ({ root: { props: {} }, content })
const banner: TemplateSection = {
  type: 'BlocksGroup',
  props: { id: 'b1', content: [{ type: 'BlocksText', props: { id: 't1', body: 'Diwali' } }] },
}

describe('withCopy', () => {
  it('puts an independent copy at the top or the end, nested ids and all', () => {
    const data = page([section('main')])
    const top = withCopy(data, banner, 'top')
    expect(top?.content.map((s) => s.type)).toEqual(['BlocksGroup', 'RichText'])
    const copy = top?.content[0]?.props as { id: string; content: TemplateSection[] }
    expect(copy.id).not.toBe('b1')
    expect(copy.content[0]?.props).toMatchObject({ body: 'Diwali' })
    expect(copy.content[0]?.props.id).not.toBe('t1')
    expect(withCopy(data, banner, 'end')?.content[1]?.type).toBe('BlocksGroup')
    expect(data.content).toHaveLength(1)
  })

  it('leaves a full page alone; hidden sections do not count', () => {
    const full = Array.from({ length: 25 }, (_, i) => section(`s${i}`))
    expect(withCopy(page(full), banner, 'end')).toBeNull()
    expect(withCopy(page([...full.slice(1), section('h', true)]), banner, 'end')).not.toBeNull()
  })
})

describe('copyToPages', () => {
  it('writes each page with room and gives Undo what was there', async () => {
    const home = page([section('h')])
    const full = page(Array.from({ length: 25 }, (_, i) => section(`s${i}`)))
    vi.mocked(api.themes.templates.get)
      .mockResolvedValueOnce({ data: home } as never)
      .mockResolvedValueOnce({ data: full } as never)
    const pages = [
      { key: 'home', suffix: '' },
      { key: 'page', suffix: 'about' },
    ] as const
    const result = await copyToPages('t1', banner, pages, 'end')
    expect(result.full).toEqual([pages[1]])
    expect(api.themes.templates.saveDraft).toHaveBeenCalledOnce()
    await undoCopyToPages('t1', result.done)
    expect(api.themes.templates.saveDraft).toHaveBeenLastCalledWith({
      themeId: 't1',
      template: 'home',
      suffix: '',
      data: home,
    })
  })
})

it('names an alternate in words', () => {
  expect(pageWords('find-your-match')).toBe('Find your match')
})
