// @vitest-environment jsdom
import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it, vi } from 'vitest'
import { customizeContent } from '@/data/customize'
import CustomizeRail from './customize-rail'

const copy = customizeContent.rail

describe('CustomizeRail (Figma 1234:163)', () => {
  it('lists the panels in Figma order, App embeds after Theme settings, help last', () => {
    render(<CustomizeRail active="sections" onChange={vi.fn()} onAdd={vi.fn()} />)
    const names = screen.getAllByRole('button').map((b) => b.getAttribute('aria-label'))
    expect(names).toEqual([
      copy.sections,
      copy.add,
      copy.ai,
      copy.pages,
      copy.media,
      copy.theme,
      copy.apps,
      copy.settings,
      copy.help,
    ])
  })

  it('opens the picked panel', async () => {
    const onChange = vi.fn()
    render(<CustomizeRail active="sections" onChange={onChange} onAdd={vi.fn()} />)
    await userEvent.setup().click(screen.getByRole('button', { name: copy.media }))
    expect(onChange).toHaveBeenCalledWith('media')
  })

  it('opens the Add popover beside the "+" instead of a panel', async () => {
    const onChange = vi.fn()
    const onAdd = vi.fn()
    render(<CustomizeRail active="sections" onChange={onChange} onAdd={onAdd} />)
    await userEvent.setup().click(screen.getByRole('button', { name: copy.add }))
    expect(onChange).not.toHaveBeenCalled()
    expect(onAdd).toHaveBeenCalledWith(expect.objectContaining({ x: expect.any(Number) }))
  })
})
