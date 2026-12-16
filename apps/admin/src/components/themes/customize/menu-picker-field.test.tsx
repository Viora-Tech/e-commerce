// @vitest-environment jsdom
import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it, vi } from 'vitest'
import MenuPickerField from './menu-picker-field'

const menu = (id: string, title: string, links: number) => ({
  id,
  title,
  handle: id,
  items: Array.from({ length: links }, (_, i) => ({ id: `${id}-${i}` })),
})

vi.mock('@/lib/customize-store-menus', () => ({
  refreshStoreMenus: vi.fn(),
  useStoreMenus: () => ({
    menus: [menu('main-menu', 'Main menu', 7), menu('footer-help', 'Footer Help', 1)],
    footerHandles: [],
    collections: [],
  }),
}))
vi.mock('next/navigation', () => ({ useRouter: () => ({ push: vi.fn() }) }))

describe('MenuPickerField', () => {
  it('lists the menus with their link counts and picks one', async () => {
    const user = userEvent.setup()
    const onChange = vi.fn()
    render(<MenuPickerField value="main-menu" onChange={onChange} />)
    await user.click(screen.getByRole('button', { name: 'Main menu' }))
    expect(await screen.findByText('7 links')).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Create menu' })).toBeTruthy()
    const edit = screen.getByText('Edit Main menu').closest('a')
    expect(edit?.getAttribute('href')).toBe('/content/menus/main-menu')
    expect(edit?.getAttribute('target')).toBe('_blank')
    await user.type(screen.getByRole('combobox'), 'help')
    expect(screen.queryByText('7 links')).toBeNull()
    await user.click(screen.getByText('Footer Help'))
    expect(onChange).toHaveBeenCalledWith('footer-help')
  })

  it('clears only a field that may be empty', async () => {
    const onChange = vi.fn()
    const { rerender } = render(<MenuPickerField value="main-menu" onChange={onChange} />)
    expect(screen.queryByRole('button', { name: 'Remove menu' })).toBeNull()
    rerender(<MenuPickerField value="main-menu" onChange={onChange} emptyLabel="No menu" />)
    await userEvent.setup().click(screen.getByRole('button', { name: 'Remove menu' }))
    expect(onChange).toHaveBeenCalledWith('')
    rerender(<MenuPickerField value="" onChange={onChange} emptyLabel="No menu" />)
    expect(screen.getByRole('button', { name: 'No menu' })).toBeTruthy()
  })
})
