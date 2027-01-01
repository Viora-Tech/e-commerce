// @vitest-environment jsdom
import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it, vi } from 'vitest'
import { themesContent } from '@/data/themes'
import { themesPageContent } from '@/data/themes-page'
import ThemeActionsMenu from './theme-actions-menu'

vi.mock('next/link', () => ({
  default: ({ href, children, ...rest }: { href: string; children?: unknown }) => (
    <a href={href} {...rest}>
      {children as never}
    </a>
  ),
}))

const copy = themesContent.library
const labels = () => screen.getAllByRole('menuitem').map((item) => item.textContent)

describe('ThemeActionsMenu', () => {
  it('lists a draft’s actions in the frame’s order, Remove last', async () => {
    const user = userEvent.setup()
    const onAction = vi.fn()
    render(
      <ThemeActionsMenu
        actions={['preview', 'publish', 'rename', 'duplicate', 'download', 'versions', 'delete']}
        codeHref="/code"
        onAction={onAction}
      />,
    )
    await user.click(screen.getByRole('button', { name: copy.actions }))
    await screen.findByRole('menuitem', { name: copy.preview })
    expect(labels()).toEqual([
      copy.preview,
      copy.publish,
      copy.rename,
      copy.duplicate,
      copy.download,
      copy.editCode,
      copy.versions,
      themesPageContent.remove,
    ])
    await user.click(screen.getByRole('menuitem', { name: copy.preview }))
    expect(onAction).toHaveBeenCalledWith('preview')
  })

  it('has no Publish or Remove on the live theme, and its Preview opens the store', async () => {
    const user = userEvent.setup()
    render(
      <ThemeActionsMenu
        actions={['rename', 'duplicate', 'download', 'versions']}
        previewHref="https://www.waimers.in/"
        codeHref="/code"
        onAction={() => undefined}
      />,
    )
    await user.click(screen.getByRole('button', { name: copy.actions }))
    const item = await screen.findByRole('menuitem', { name: copy.preview })
    const link = item.closest('a') ?? item
    expect(link.getAttribute('href')).toBe('https://www.waimers.in/')
    expect(link.getAttribute('target')).toBe('_blank')
    expect(labels()).not.toContain(copy.publish)
    expect(labels()).not.toContain(themesPageContent.remove)
  })
})
