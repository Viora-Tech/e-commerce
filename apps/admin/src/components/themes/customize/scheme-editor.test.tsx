// @vitest-environment jsdom
import { defaultTheme, type Theme } from '@commerce/core/theme'
import { fireEvent, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it, vi } from 'vitest'
import { customizeContent } from '@/data/customize'
import SchemeEditor from './scheme-editor'

const copy = customizeContent.themePanel

/** A scheme the light pages do not use, so ⋯ can offer it. */
const other = defaultTheme.schemes.find((s) => s.id !== defaultTheme.lightScheme)

function setup(theme: Theme = defaultTheme, id = other?.id ?? '') {
  const onChange = vi.fn()
  const onClose = vi.fn()
  render(<SchemeEditor theme={theme} schemeId={id} onChange={onChange} onClose={onClose} />)
  return { onChange, onClose, user: userEvent.setup() }
}

describe('SchemeEditor (Figma "Editor sidebars · Shopify copy", frame 6)', () => {
  it('names the scheme and lists its eight colours', () => {
    if (!other) return
    setup()
    expect(screen.getByRole('heading', { name: copy.editingScheme(other.name) })).toBeTruthy()
    for (const label of Object.values(copy.schemeRoles)) {
      expect(screen.getByLabelText(copy.hexOf(label))).toBeTruthy()
    }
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

  it('sets the light pages scheme from ⋯, and closes with ×', async () => {
    if (!other) return
    const { onChange, onClose, user } = setup()
    await user.click(screen.getByRole('button', { name: copy.schemeMore(other.name) }))
    await user.click(await screen.findByRole('menuitem', { name: copy.useOnLight }))
    expect(onChange.mock.calls[0]?.[0].lightScheme).toBe(other.id)
    await user.click(screen.getByRole('button', { name: copy.closeScheme }))
    expect(onClose).toHaveBeenCalled()
  })
})
