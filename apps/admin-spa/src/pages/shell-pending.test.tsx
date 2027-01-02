// @vitest-environment jsdom
import { render, screen } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import ShellPending from './shell-pending'

// The detail frame measures its columns; jsdom has no ResizeObserver.
globalThis.ResizeObserver ??= class {
  observe() {}
  unobserve() {}
  disconnect() {}
} as unknown as typeof ResizeObserver

let pathname = '/'
vi.mock('@tanstack/react-router', () => ({
  useLocation: ({ select }: { select: (l: { pathname: string }) => string }) =>
    select({ pathname }),
}))

function show(path: string) {
  pathname = path
  return render(<ShellPending />)
}

describe('ShellPending', () => {
  it('draws the real sidebar menu with the open section lit', () => {
    const { container } = show('/orders/drafts')
    for (const label of ['Home', 'Orders', 'Products', 'Customers', 'Settings', 'Apps']) {
      expect(screen.getAllByText(label).length).toBeGreaterThan(0)
    }
    // The open section lists its sub-pages; the page on screen is marked.
    expect(screen.getByText('Abandoned checkouts')).toBeTruthy()
    const drafts = screen.getByText('Drafts').closest('li')
    expect(drafts?.className).toContain('bg-sidebar-accent')
    // Nothing in the rail is a link or a button yet, and it is hidden from screen readers.
    expect(container.querySelector('a, button')).toBeNull()
  })

  it('shows a list page as its title and a table', () => {
    const { container } = show('/customers')
    expect(screen.getByRole('heading', { name: 'Customers' })).toBeTruthy()
    expect(container.querySelector('table')).not.toBeNull()
  })

  it('shows a record as cards, not a table', () => {
    const { container } = show('/products/p1')
    expect(container.querySelector('table')).toBeNull()
    expect(container.querySelectorAll('[data-slot=skeleton]').length).toBeGreaterThan(10)
  })

  it('holds still for reduced motion and marks itself busy', () => {
    const root = show('/').container.firstElementChild
    expect(root?.getAttribute('aria-busy')).toBe('true')
    expect(root?.className).toContain('motion-reduce:[&_[data-slot=skeleton]]:animate-none')
  })
})
