// @vitest-environment jsdom
import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it, vi } from 'vitest'
import SelectResourceDialog from './select-resource-dialog'

const { rows } = vi.hoisted(() => ({
  rows: [
    { kind: 'collection', id: 'a', title: 'Mice', href: '/collections/mice', productCount: 24 },
    { kind: 'collection', id: 'b', title: 'Pads', href: '/collections/pads', productCount: 1 },
  ],
}))
vi.mock('@/lib/customize-link-targets', () => ({ searchLinkTargets: vi.fn(async () => rows) }))

describe('SelectResourceDialog', () => {
  it('ticks the current one and changes nothing until Select', async () => {
    const user = userEvent.setup()
    const onSelect = vi.fn()
    const onClose = vi.fn()
    render(
      <SelectResourceDialog
        open
        kind="collection"
        current="/collections/mice"
        onClose={onClose}
        onSelect={onSelect}
      />,
    )
    expect((await screen.findByRole('radio', { name: /Mice/ })).ariaChecked).toBe('true')
    expect(screen.getByText('24 products')).toBeTruthy()
    expect(screen.getByText('1 product')).toBeTruthy()
    const select = screen.getByRole('button', { name: 'Select' }) as HTMLButtonElement
    expect(select.disabled).toBe(true)
    await user.click(screen.getByText('Pads'))
    expect(onSelect).not.toHaveBeenCalled()
    await user.click(select)
    expect(onSelect).toHaveBeenCalledWith(rows[1])
    expect(onClose).toHaveBeenCalled()
  })
})
