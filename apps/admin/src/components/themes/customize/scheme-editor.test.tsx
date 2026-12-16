// @vitest-environment jsdom
import { defaultTheme, type Theme } from '@commerce/core/theme'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it, vi } from 'vitest'
import { customizeContent } from '@/data/customize'
import SchemeEditor from './scheme-editor'

const copy = customizeContent.themePanel

/** The open page's tree: one section on scheme-2 when `pageScheme` says so. */
let pageScheme = 'none'
vi.mock('@/lib/customize-puck', () => ({
  useCustomizePuck: (select: (s: unknown) => unknown) =>
    select({
      appState: { data: { content: [{ props: { style: { colorScheme: pageScheme } } }] } },
    }),
}))

/** A scheme the light pages do not use, so ⋯ can offer it. */
const other = defaultTheme.schemes.find((s) => s.id !== defaultTheme.lightScheme)

function setup(theme: Theme = defaultTheme, id = other?.id ?? '') {
  const onChange = vi.fn()
  const onClose = vi.fn()
  render(<SchemeEditor theme={theme} schemeId={id} onChange={onChange} onClose={onClose} />)
  return { onChange, onClose, user: userEvent.setup() }
}

describe('SchemeEditor (frame 34)', () => {
  it('names the scheme and lists its eight colours', () => {
    if (!other) return
    setup()
    expect(screen.getByRole('heading', { name: other.name })).toBeTruthy()
    for (const label of Object.values(copy.schemeRoles)) {
      expect(screen.getByLabelText(copy.hexOf(label))).toBeTruthy()
    }
  })

  it('lists solid button colours only for a scheme that has its own', () => {
    if (!other) return
    const solid = { ...other, solidButton: '#6c3baa', solidButtonText: '#ffffff' }
    setup()
    expect(screen.queryByLabelText(copy.hexOf(copy.solidRoles.solidButton))).toBeNull()
    cleanup()
    setup({ ...defaultTheme, schemes: [solid] }, solid.id)
    expect(screen.getByLabelText(copy.hexOf(copy.solidRoles.solidButton))).toBeTruthy()
    expect(screen.getByLabelText(copy.hexOf(copy.solidRoles.solidButtonText))).toBeTruthy()
  })

  it('edits only this scheme', () => {
    if (!other) return
    const { onChange } = setup()
    fireEvent.change(screen.getByLabelText(copy.hexOf(copy.schemeRoles.accent)), {
      target: { value: '#123456' },
    })
    const next: Theme = onChange.mock.calls[0]?.[0]
    expect(next.schemes.find((s) => s.id === other.id)?.accent).toBe('#123456')
    expect(next.schemes.filter((s) => s.accent === '#123456')).toHaveLength(1)
  })

  it('sets the light pages scheme from ⋯, and goes back with ‹', async () => {
    if (!other) return
    const { onChange, onClose, user } = setup()
    await user.click(screen.getByRole('button', { name: copy.schemeMore(other.name) }))
    await user.click(await screen.findByRole('menuitem', { name: copy.useOnLight }))
    expect(onChange.mock.calls[0]?.[0].lightScheme).toBe(other.id)
    await user.click(screen.getByRole('button', { name: copy.closeScheme }))
    expect(onClose).toHaveBeenCalled()
  })

  it('duplicates and renames from ⋯', async () => {
    if (!other) return
    const { onChange, user } = setup()
    await user.click(screen.getByRole('button', { name: copy.schemeMore(other.name) }))
    await user.click(await screen.findByRole('menuitem', { name: copy.duplicateScheme }))
    const next: Theme = onChange.mock.calls[0]?.[0]
    expect(next.schemes).toHaveLength(defaultTheme.schemes.length + 1)
    expect(next.schemes.at(-1)?.name).toBe(copy.schemeCopyName(other.name))
    expect(new Set(next.schemes.map((s) => s.id)).size).toBe(next.schemes.length)
  })

  it('offers Delete only when no page default and no section here uses it', async () => {
    if (!other) return
    pageScheme = 'none'
    const { onChange, onClose, user } = setup()
    await user.click(screen.getByRole('button', { name: copy.schemeMore(other.name) }))
    await user.click(await screen.findByRole('menuitem', { name: copy.deleteScheme }))
    const next: Theme = onChange.mock.calls[0]?.[0]
    expect(next.schemes.some((s) => s.id === other.id)).toBe(false)
    expect(onClose).toHaveBeenCalled()
  })

  it('hides Delete while a section on this page uses the scheme', async () => {
    if (!other) return
    pageScheme = other.id
    const { user } = setup()
    await user.click(screen.getByRole('button', { name: copy.schemeMore(other.name) }))
    await screen.findByRole('menuitem', { name: copy.duplicateScheme })
    expect(screen.queryByRole('menuitem', { name: copy.deleteScheme })).toBeNull()
    pageScheme = 'none'
  })
})
