// @vitest-environment jsdom
import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it, vi } from 'vitest'
import { customizeContent } from '@/data/customize'
import CustomizeRail from './customize-rail'

const copy = customizeContent.rail

describe('CustomizeRail (Figma 682:82056)', () => {
  it('lists the panels in Figma order, help last, with no App embeds button', () => {
    render(<CustomizeRail active="sections" onChange={vi.fn()} />)
    const names = screen.getAllByRole('button').map((b) => b.getAttribute('aria-label'))
    expect(names).toEqual([
      copy.sections,
      copy.add,
      copy.ai,
      copy.pages,
      copy.media,
      copy.theme,
      copy.settings,
      copy.help,
    ])
  })

  it('opens the picked panel', async () => {
    const onChange = vi.fn()
    render(<CustomizeRail active="sections" onChange={onChange} />)
    await userEvent.setup().click(screen.getByRole('button', { name: copy.media }))
    expect(onChange).toHaveBeenCalledWith('media')
  })
})
