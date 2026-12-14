// @vitest-environment jsdom
import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it, vi } from 'vitest'
import { customizeContent } from '@/data/customize'
import ShortcutsDialog from './shortcuts-dialog'

const copy = customizeContent.help

describe('ShortcutsDialog', () => {
  it('lists every shortcut under its title, in three groups, one key cap per key', () => {
    render(<ShortcutsDialog open onOpenChange={() => {}} />)
    expect(screen.getByRole('dialog', { name: copy.dialogTitle })).toBeTruthy()
    for (const name of Object.values(copy.keys)) expect(screen.getByText(name)).toBeTruthy()
    for (const name of Object.values(copy.groups)) expect(screen.getByText(name)).toBeTruthy()
    const device = screen.getByText(copy.keys.device).closest('div')
    expect([...(device?.querySelectorAll('kbd') ?? [])].map((k) => k.textContent)).toEqual([
      '1',
      '2',
      '3',
    ])
  })

  it('closes from Close', async () => {
    const onOpenChange = vi.fn()
    render(<ShortcutsDialog open onOpenChange={onOpenChange} />)
    // The footer's Close and the corner X share the name; each closes the dialog.
    for (const button of screen.getAllByRole('button', { name: copy.close })) {
      await userEvent.setup().click(button)
    }
    expect(onOpenChange.mock.calls.map((c) => c[0])).toEqual([false, false])
  })
})
