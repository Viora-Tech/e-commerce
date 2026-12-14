// @vitest-environment jsdom
import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it, vi } from 'vitest'
import { customizeContent } from '@/data/customize'
import CustomizeRail from './customize-rail'

const copy = customizeContent.rail

describe('CustomizeRail (Shopify switcher, three panels)', () => {
  it('lists only Sections, Theme settings and App embeds', () => {
    render(<CustomizeRail active="sections" onChange={vi.fn()} />)
    const names = screen.getAllByRole('button').map((b) => b.getAttribute('aria-label'))
    expect(names).toEqual([copy.sections, copy.theme, copy.apps])
  })

  it('opens the picked panel', async () => {
    const onChange = vi.fn()
    render(<CustomizeRail active="sections" onChange={onChange} />)
    await userEvent.setup().click(screen.getByRole('button', { name: copy.apps }))
    expect(onChange).toHaveBeenCalledWith('apps')
  })
})
