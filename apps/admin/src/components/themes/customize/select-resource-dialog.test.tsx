// @vitest-environment jsdom
import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it, vi } from 'vitest'
import SelectResourceDialog from './select-resource-dialog'

const { rows } = vi.hoisted(() => ({
  rows: [
    { kind: 'collection', id: 'a', title: 'Mice', href: '/collections/mice', productCount: 24 },
    {
      kind: 'collection',
      id: 'b',
      title: 'Pads',
      href: '/collections/pads',
      productCount: 1,
      notLive: 'draft',
    },
  ],
}))
vi.mock('@/lib/customize-link-targets', () => ({
  searchLinkTargets: vi.fn(async () => rows),
  searchLiveTargets: vi.fn(async () => rows.slice(0, 1)),
}))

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

  it('marks a draft for a setting and leaves it out of the preview choice', async () => {
    const props = {
      open: true,
      kind: 'collection',
      current: null,
      onClose: () => {},
      onSelect: () => {},
    } as const
    const { unmount } = render(<SelectResourceDialog {...props} />)
    expect(await screen.findByText('Draft')).toBeTruthy()
    unmount()
    render(<SelectResourceDialog {...props} liveOnly />)
    expect(await screen.findByText('Mice')).toBeTruthy()
    expect(screen.queryByText('Pads')).toBeNull()
  })
})
