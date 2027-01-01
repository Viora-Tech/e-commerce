// @vitest-environment jsdom
import { THEME_FONTS } from '@commerce/core/theme'
import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it, vi } from 'vitest'
import { themesContent } from '@/data/themes'
import FontPicker from './font-picker'

const copy = themesContent.typography

describe('FontPicker (frame 33)', () => {
  it('lists the theme fonts first, ticks the chosen one and picks another', async () => {
    const onChange = vi.fn()
    const user = userEvent.setup()
    render(
      <FontPicker
        compact
        label="Heading font"
        kind="heading"
        value="archivo"
        inTheme={['archivo', 'figtree']}
        onChange={onChange}
      />,
    )
    await user.click(screen.getByRole('button', { name: 'Heading font' }))
    const theme = await screen.findByRole('group', { name: copy.inTheme })
    expect(theme.textContent).toContain(THEME_FONTS.archivo.label)
    expect(theme.textContent).toContain(THEME_FONTS.figtree.label)
    // One tick per row: the one the shared list item draws itself.
    const chosen = screen.getByRole('option', { name: THEME_FONTS.archivo.label })
    expect(chosen.querySelectorAll('svg')).toHaveLength(1)
    await user.type(screen.getByPlaceholderText(copy.search), THEME_FONTS.figtree.label)
    await user.click(screen.getByRole('option', { name: THEME_FONTS.figtree.label }))
    expect(onChange).toHaveBeenCalledWith('figtree')
  })
})
