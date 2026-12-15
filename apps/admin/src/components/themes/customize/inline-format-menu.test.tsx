// @vitest-environment jsdom
import { fireEvent, render, screen } from '@testing-library/react'
import type { ReactNode } from 'react'
import { describe, expect, it, vi } from 'vitest'
import { customizeContent } from '@/data/customize'
import InlineFormatMenu from './inline-format-menu'

const ask = vi.hoisted(() => vi.fn())

vi.mock('@puckeditor/core', () => {
  const Menu = ({ children }: { children: ReactNode }) => <div>{children}</div>
  Menu.Group = ({ children }: { children: ReactNode }) => <div>{children}</div>
  return { RichTextMenu: Menu }
})
vi.mock('./richtext-format-controls', () => ({ default: () => null }))
vi.mock('@/lib/customize-canvas-events', () => ({ requestAskAi: ask }))
vi.mock('@/lib/customize-puck', () => ({
  useCustomizePuck: (select: (s: unknown) => unknown) =>
    select({
      selectedItem: { type: 'Hero', props: { id: 'hero-1' } },
      config: { components: { Hero: { label: 'Hero banner' } } },
    }),
}))

const editor = { isActive: () => false, getAttributes: () => ({}), commands: {} } as never
const menuProps = { editor, editorState: null, readOnly: false, children: null }

describe('InlineFormatMenu (frame 41)', () => {
  it('on the canvas offers Rewrite, which asks AI about the block at once', () => {
    render(<InlineFormatMenu {...menuProps} />)
    expect(
      screen.queryByRole('button', { name: customizeContent.toolbar.clearFormatting }),
    ).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: customizeContent.toolbar.rewrite }))
    expect(ask).toHaveBeenCalledWith({
      blockId: 'hero-1',
      label: 'Hero banner',
      ask: customizeContent.ai.target.chips[0],
    })
  })

  it('in the panel keeps clear formatting instead', () => {
    render(<InlineFormatMenu {...menuProps} set="full" />)
    expect(
      screen.getByRole('button', { name: customizeContent.toolbar.clearFormatting }),
    ).toBeTruthy()
    expect(screen.queryByRole('button', { name: customizeContent.toolbar.rewrite })).toBeNull()
  })
})
