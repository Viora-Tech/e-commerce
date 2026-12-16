// @vitest-environment jsdom
import { fireEvent, render, screen } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import { customizeContent } from '@/data/customize'
import ColourPicker from './colour-picker'

const copy = customizeContent.colourField

vi.mock('@/lib/customize-theme-context', () => ({
  useThemePreview: () => ({
    schemes: [
      {
        background: '#FFFFFF',
        text: '#111111',
        button: '#6E33D9',
        accent: '#111111',
        surface: '#F4F4F5',
      },
    ],
  }),
}))

describe('ColourPicker (frame 32)', () => {
  it('offers the theme colours as dots, once each', () => {
    const onChange = vi.fn()
    render(<ColourPicker value="#000000" onChange={onChange} />)
    const dots = screen.getAllByRole('button')
    expect(dots).toHaveLength(4)
    // Ten equal columns, as many as the most dots, so the last one never wraps to a second line.
    expect(dots[0]?.parentElement?.className).toContain('grid-cols-10')
    fireEvent.click(screen.getByRole('button', { name: copy.pickColour('#6E33D9') }))
    expect(onChange).toHaveBeenCalledWith('#6E33D9')
  })

  it('takes a typed code and moves the hue with the arrow keys', () => {
    const onChange = vi.fn()
    render(<ColourPicker value="#FF0000" onChange={onChange} />)
    fireEvent.change(screen.getByLabelText(copy.hex), { target: { value: '22c55e' } })
    expect(onChange).toHaveBeenLastCalledWith('#22C55E')
    fireEvent.keyDown(screen.getByRole('slider', { name: copy.hue }), { key: 'ArrowRight' })
    expect(onChange).toHaveBeenCalledTimes(2)
  })
})
